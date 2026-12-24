# DynamoDB

Identifier: `dynamodb`. Status: **partial**. The exporter writes the structure of each
[data store](../modules/data.md#data-stores) of Amazon DynamoDB as an AWS CloudFormation template,
with a table resource for each table, its key and its secondary indexes, and in its `Metadata` the
attributes and texts that DynamoDB itself does not keep. The items of the tables are requests of
BatchWriteItem. CloudFormation creates the tables, and the AWS CLI writes the items; the free
DynamoDB Local and NoSQL Workbench show them without an AWS account. DynamoDB has more than the
model holds: capacities, streams, expiry, encryption, imports and vector indexes are not covered
yet.

- **Version:** the
  [`AWS::DynamoDB::Table`](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-dynamodb-table.html)
  resource of CloudFormation, and the request of
  [BatchWriteItem](https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_BatchWriteItem.html).
  A store is written when its `engine` names DynamoDB.
- **Validator:** [cfn-lint](https://github.com/aws-cloudformation/cfn-lint), and DynamoDB Local.
  When `OECM_CFN_LINT` names cfn-lint, the export tests check every template with it, with no
  error, warning or note. When `OECM_DYNAMODB_URL` names DynamoDB Local, they create every table
  under a name of its own, write every item, and read back the keys, indexes and items that the
  exporter does not report as left out ([Checks](https://github.com/oecm-org/oecm-tools/blob/main/CONTRIBUTING.md#checks)).
- **Output:** for each store of DynamoDB and each data snapshot of one, a template
  `<namespace>/<local identifier>.cloudformation.yaml`, and its items in
  `<local identifier>.items.json`, or in `<local identifier>.items.<n>.json` when there are more
  than 25, which one request takes. A store in the root namespace has no namespace directory.

## Coverage matrix

### Templates

| DynamoDB                                                                                                                                                                     | Model                                                                                                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A template                                                                                                                                                                   | A data store of DynamoDB, with its tables; or a [data snapshot](../modules/data.md#snapshots) of one, with its structure.                                                                          |
| `AWSTemplateFormatVersion`                                                                                                                                                   | Not model data: the version of the format of templates, `2010-09-09`.                                                                                                                              |
| `Description` of a template                                                                                                                                                  | The `name` of the store or snapshot, else its local identifier, cut to the 1024 bytes that CloudFormation takes.                                                                                   |
| `Metadata` of a template: `Name`, `Summary`, `Description`, `Snapshot`                                                                                                       | The `name` of the store or snapshot, else its local identifier, its `summary` and `description`; of a snapshot its store as `Store`, and its `origin`, `environment`, `capturedAt` and `revision`. |
| `Metadata` of a template: `Enums` with `Name`, `Description` and `Values`                                                                                                    | The enums of the store that attributes use: `name`, `description`, and `values` with `name` and `description`.                                                                                     |
| `Resources`, `Type`, `Properties`                                                                                                                                            | A [table](../modules/data.md#tables) of the store, as a resource of type `AWS::DynamoDB::Table`, by a logical ID of the letters and digits of its identifier.                                      |
| `Parameters`, `Rules`, `Mappings`, `Conditions`, `Transform`, `Outputs`, `DependsOn`, `Condition`, `DeletionPolicy`, `UpdatePolicy`, `UpdateReplacePolicy`, `CreationPolicy` | Not covered yet: the model has no parameters, outputs or policies of a deployment of tables.                                                                                                       |

### Tables

| DynamoDB                                                                                                                                                                                                                                                                                                                                                                             | Model                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TableName`                                                                                                                                                                                                                                                                                                                                                                          | The `name` of the table, else its local identifier.                                                                                                                                      |
| `KeySchema`: `AttributeName`, `KeyType`: `HASH`, `RANGE`                                                                                                                                                                                                                                                                                                                             | The `columns` of the `primaryKey`: the partition key, then the sort key.                                                                                                                 |
| `AttributeDefinitions`: `AttributeName`, `AttributeType`: `S`, `N`, `B`                                                                                                                                                                                                                                                                                                              | The key columns of the table and of its indexes, by their `type`: `S` or `string`, `N` or `number`, `B` or `binary`, in any case; and `S` for an enum of the store.                      |
| `GlobalSecondaryIndexes`: `IndexName`, `KeySchema`                                                                                                                                                                                                                                                                                                                                   | `indexes` whose `type` is global or not given: `name`, else the names of its columns and `index` joined by `-`; and `columns`, a partition key and a sort key.                           |
| `LocalSecondaryIndexes`                                                                                                                                                                                                                                                                                                                                                              | `indexes` whose `type` is local, with the partition key of the table and a sort key.                                                                                                     |
| `Projection`: `ProjectionType`: `ALL`                                                                                                                                                                                                                                                                                                                                                | An index of the model, which has every attribute of the items.                                                                                                                           |
| `Metadata` of a table: `Title`, `Description`, `KeyDescription`, `Indexes`                                                                                                                                                                                                                                                                                                           | The `title` of the table, its `description`, else its `summary`, the `description` of its `primaryKey`, and the `description` of its indexes, with their `IndexName`.                    |
| `Metadata` of a table: `Attributes`, with `AttributeName`, `AttributeType`, `Enum`, `Nullable`, `Title`, `Description`, `Fields`, `Items`                                                                                                                                                                                                                                            | The `columns` of the table: `name`; `type`, as a type of DynamoDB, or as the enum that it names; `nullable`, `title`, `description`; and the `fields` and `items` of each, at any depth. |
| `AttributeType` of an attribute: `BOOL`, `NULL`, `M`, `L`, `SS`, `NS`, `BS`                                                                                                                                                                                                                                                                                                          | `type` of a column, field or item: `BOOL` or `boolean`, `NULL` or `null`, `M` or `map`, `L` or `list`, `SS` or `string set`, `NS` or `number set`, `BS` or `binary set`.                 |
| `BillingMode`: `PAY_PER_REQUEST`                                                                                                                                                                                                                                                                                                                                                     | Not model data: how AWS charges for a table. Each table is on demand, which needs no capacities.                                                                                         |
| `PROVISIONED`, `ProvisionedThroughput`, `ReadCapacityUnits`, `WriteCapacityUnits`, `OnDemandThroughput`, `MaxReadRequestUnits`, `MaxWriteRequestUnits`, `WarmThroughput`, `ReadUnitsPerSecond`, `WriteUnitsPerSecond`                                                                                                                                                                | Not covered yet: the model has no capacities of tables.                                                                                                                                  |
| `INCLUDE`, `KEYS_ONLY`, `NonKeyAttributes`                                                                                                                                                                                                                                                                                                                                           | Not covered yet: the model has no attributes that an index includes.                                                                                                                     |
| `Tags`, `Key`, `Value`                                                                                                                                                                                                                                                                                                                                                               | Not covered yet: the `tags` of the model are words, not keys with values.                                                                                                                |
| `StreamSpecification`, `StreamViewType`, `NEW_AND_OLD_IMAGES`, `NEW_IMAGE`, `OLD_IMAGE`, `KinesisStreamSpecification`, `StreamArn`, `ApproximateCreationDateTimePrecision`, `MICROSECOND`, `MILLISECOND`                                                                                                                                                                             | Not covered yet: the model has no streams of the changes of a table.                                                                                                                     |
| `TimeToLiveSpecification`, `Enabled`                                                                                                                                                                                                                                                                                                                                                 | Not covered yet: the model has no expiry of items.                                                                                                                                       |
| `SSESpecification`, `SSEEnabled`, `SSEType`, `KMS`, `KMSMasterKeyId`, `PointInTimeRecoverySpecification`, `PointInTimeRecoveryEnabled`, `RecoveryPeriodInDays`, `DeletionProtectionEnabled`, `ResourcePolicy`, `PolicyDocument`, `TableClass`, `STANDARD`, `STANDARD_INFREQUENT_ACCESS`, `ContributorInsightsSpecification`, `Mode`, `ACCESSED_AND_THROTTLED_KEYS`, `THROTTLED_KEYS` | Not covered yet: the model has no encryption, backups, protection, policies, storage classes or monitoring of tables.                                                                    |
| `ImportSourceSpecification`, `InputFormat`, `InputCompressionType`, `InputFormatOptions`, `Csv`, `Delimiter`, `HeaderList`, `S3BucketSource`, `S3Bucket`, `S3BucketOwner`, `S3KeyPrefix`, `CSV`, `DYNAMODB_JSON`, `ION`, `GZIP`, `ZSTD`, `NONE`                                                                                                                                      | Not covered yet: the model has no imports of data into a table.                                                                                                                          |
| `VectorIndexes`, `Dimensions`, `DistanceFunction`, `COSINE`, `DOT_PRODUCT`, `EUCLIDEAN`, `SearchSchema`, `SearchSchemaElementType`, `INLINE_FILTER`, `VectorAttribute`                                                                                                                                                                                                               | Not covered yet: the model has no vector indexes.                                                                                                                                        |
| `Arn`                                                                                                                                                                                                                                                                                                                                                                                | Derived by AWS: the identifier that it gives a table it creates.                                                                                                                         |
| `HashKeyElement`                                                                                                                                                                                                                                                                                                                                                                     | Deprecated by `KeySchema`.                                                                                                                                                               |

### Items

| DynamoDB                              | Model                                                                                                                                                            |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An items file                         | The `records` of the tables that are not `example` rows, at most 25 to a file, by the `TableName` of their table.                                                |
| `PutRequest`, `Item`                  | A row, by column name, with the key of its table.                                                                                                                |
| `S`, `N`, `B`, `BOOL`, `NULL`         | A value of a row, by the type of its column: a string, a number, base64 of a binary, a boolean; a null value as `NULL`; and by the value of a column of no type. |
| `M`, `L`, `SS`, `NS`, `BS` of an item | Not covered yet: the rows of the model hold no values of fields, lists or sets.                                                                                  |
| `DeleteRequest`                       | Not model data: a change of the items that a table holds.                                                                                                        |

## Export

Templates are YAML 1.1, which quotes strings such as dates and `yes`, so that CloudFormation reads
each text as a string. Items files are JSON.

- **Order:** the tables of a template by identifier, and of a snapshot in the order of the
  snapshot; the items of a file by table, in the order of the rows.
- **Snapshots:** a snapshot template has the snapshot's enums and its table structures with
  columns and keys, with the `name`, `schema`, `description` and `summary` of the model's table
  where it gives none.

The exporter reports:

- `export-left-out` for a key-value store whose engine is not DynamoDB; a table without a
  primary key or with one of more than two columns, and a key or index attribute whose type is not
  `S`, `N` or `B`, which leave out the table or the index; the `name` and `type` of a primary key;
  a `type` that DynamoDB does not have; an index with an expression, `order`, `unique`, another
  type than global or local, or not one or two columns, and a local index without the partition
  key of the table; `uniqueKeys`, `checks`, `relations`, and the `unique`, `checks`, `default`,
  `defaultExpression` and `autoIncrement` of columns; an expression in a row, a value that is not
  of its column's type, and a row without its key; and an enum that no attribute uses;
- `export-invalid-name` for a table or index whose name is not 3 to 255 letters, digits, `_`, `-`
  and `.`, and for two tables of a store, or two indexes of a table, with the same name; the table
  or index is left out;
- `export-changed` for the `schema` of a table, as DynamoDB has no schemas, and for a table of
  another `kind` than table, which is written as a table.

### Not in the files

DynamoDB has no place for the members of stores and tables other than those above, such as the
`kind`, `owner`, `lifecycle`, `tags`, `links`, `domain` and `properties` of tables, and the
`summary` of a table with a `description`; nor for the `schema` of tables, constraints and
relations, the `lineage` of tables (in [DBML](dbml.md)), the `properties` and extensions of
columns, keys and indexes, and example rows. The exporter leaves them out. Groups, people, systems,
components and the other entities that are not data, `reads` and `writes` relationships, and the
stores of other kinds, such as relational ones in [SQL DDL](sql.md), are in other formats.
