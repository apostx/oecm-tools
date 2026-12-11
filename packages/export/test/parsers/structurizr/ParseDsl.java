// Parses a Structurizr DSL file with the official parser and prints the workspace as JSON, or the
// parser's error on stderr with exit code 1. Used by the Structurizr export tests.
import com.structurizr.Workspace;
import com.structurizr.dsl.StructurizrDslParser;
import com.structurizr.util.WorkspaceUtils;
import java.io.File;

public class ParseDsl {
    public static void main(String[] args) throws Exception {
        StructurizrDslParser parser = new StructurizrDslParser();
        try {
            parser.parse(new File(args[0]));
        } catch (Exception e) {
            System.err.println("ERROR " + e.getMessage());
            System.exit(1);
        }
        Workspace workspace = parser.getWorkspace();
        System.out.println(WorkspaceUtils.toJson(workspace, true));
    }
}
