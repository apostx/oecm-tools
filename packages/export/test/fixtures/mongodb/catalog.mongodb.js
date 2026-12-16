// catalog
//
// For mongosh, the MongoDB Shell: mongosh <connection string> <this file>.

db.createCollection("products", {
  "validator": {
    "$jsonSchema": {
      "bsonType": "object",
      "properties": {
        "name": {
          "bsonType": "string"
        }
      }
    }
  }
});
