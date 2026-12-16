// Reads the files of an Avro export with the Apache Avro Java library: each .avsc file of a
// directory with a schema parser of its own, each .avpr file as a protocol. Prints a JSON object
// with, by file, the full names of the named schemas and the logical types that the library takes
// as invalid; and, for each value of the JSON file named by a second argument ({"file", "value"}
// objects, the value in the Avro JSON encoding), the value decoded and encoded again. The output
// escapes every character beyond ASCII, so that it reads the same in any locale. Prints the
// library's error on stderr with exit code 1 when a file or a value does not read. Used by the
// Avro export tests.
import com.fasterxml.jackson.core.json.JsonWriteFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collection;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.stream.Stream;
import org.apache.avro.LogicalType;
import org.apache.avro.LogicalTypes;
import org.apache.avro.Protocol;
import org.apache.avro.Schema;
import org.apache.avro.generic.GenericDatumReader;
import org.apache.avro.generic.GenericDatumWriter;
import org.apache.avro.io.DecoderFactory;
import org.apache.avro.io.EncoderFactory;
import org.apache.avro.io.JsonEncoder;

public class CheckAvro {
    private static final Set<String> KNOWN = Set.of(
        "decimal", "big-decimal", "uuid", "date", "time-millis", "time-micros",
        "timestamp-millis", "timestamp-micros", "timestamp-nanos", "local-timestamp-millis",
        "local-timestamp-micros", "local-timestamp-nanos", "duration");

    public static void main(String[] args) throws Exception {
        ObjectMapper mapper = new ObjectMapper();
        Path root = Path.of(args[0]);
        ObjectNode output = mapper.createObjectNode();
        ObjectNode files = output.putObject("files");
        List<Path> paths;
        try (Stream<Path> walk = Files.walk(root)) {
            paths = walk.filter(Files::isRegularFile)
                .filter(path -> path.toString().endsWith(".avsc") || path.toString().endsWith(".avpr"))
                .sorted()
                .toList();
        }
        for (Path path : paths) {
            String name = root.relativize(path).toString().replace(File.separatorChar, '/');
            Collection<Schema> schemas = new ArrayList<>();
            try {
                if (name.endsWith(".avpr")) {
                    Protocol protocol = Protocol.parse(path.toFile());
                    schemas.addAll(protocol.getTypes());
                    for (Protocol.Message message : protocol.getMessages().values()) {
                        schemas.add(message.getRequest());
                        schemas.add(message.getResponse());
                        schemas.add(message.getErrors());
                    }
                } else {
                    schemas.add(new Schema.Parser().parse(path.toFile()));
                }
            } catch (Exception e) {
                System.err.println("ERROR " + name + ": " + e.getMessage());
                System.exit(1);
            }
            Set<String> names = new TreeSet<>();
            List<String> invalid = new ArrayList<>();
            Map<Schema, Boolean> seen = new IdentityHashMap<>();
            for (Schema schema : schemas) walk(schema, names, invalid, seen);
            ObjectNode file = files.putObject(name);
            ArrayNode namesNode = file.putArray("names");
            names.forEach(namesNode::add);
            ArrayNode invalidNode = file.putArray("invalidLogicalTypes");
            invalid.forEach(invalidNode::add);
        }
        ArrayNode values = output.putArray("values");
        if (args.length > 1) {
            for (JsonNode item : mapper.readTree(new File(args[1]))) {
                String file = item.get("file").asText();
                String value = item.get("value").asText();
                try {
                    Schema schema = new Schema.Parser().parse(root.resolve(file).toFile());
                    GenericDatumReader<Object> reader = new GenericDatumReader<>(schema);
                    Object datum = reader.read(null, DecoderFactory.get().jsonDecoder(schema, value));
                    ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                    JsonEncoder encoder = EncoderFactory.get().jsonEncoder(schema, bytes);
                    new GenericDatumWriter<Object>(schema).write(datum, encoder);
                    encoder.flush();
                    values.add(bytes.toString(StandardCharsets.UTF_8));
                } catch (Exception e) {
                    System.err.println("ERROR " + file + " " + value + ": " + e.getMessage());
                    System.exit(1);
                }
            }
        }
        System.out.println(
            mapper.writerWithDefaultPrettyPrinter()
                .with(JsonWriteFeature.ESCAPE_NON_ASCII)
                .writeValueAsString(output));
    }

    /** Collects the full names of named schemas, and logical types that the library ignores. */
    private static void walk(
        Schema schema, Set<String> names, List<String> invalid, Map<Schema, Boolean> seen) {
        if (seen.put(schema, true) != null) return;
        String logical = schema.getProp("logicalType");
        if (logical != null && KNOWN.contains(logical)) {
            LogicalType parsed = LogicalTypes.fromSchemaIgnoreInvalid(schema);
            if (parsed == null) invalid.add(logical + " on " + schema.getType().getName());
        }
        switch (schema.getType()) {
            case RECORD -> {
                // The request of a message is a record without a name.
                if (schema.getFullName() != null) names.add(schema.getFullName());
                for (Schema.Field field : schema.getFields()) walk(field.schema(), names, invalid, seen);
            }
            case ENUM, FIXED -> names.add(schema.getFullName());
            case ARRAY -> walk(schema.getElementType(), names, invalid, seen);
            case MAP -> walk(schema.getValueType(), names, invalid, seen);
            case UNION -> {
                for (Schema branch : schema.getTypes()) walk(branch, names, invalid, seen);
            }
            default -> { }
        }
    }
}
