// shop-docs-captured
//
// A snapshot of Shop documents; origin: captured; capturedAt: 2026-10-05
//
// For mongosh, the MongoDB Shell: mongosh <connection string> <this file>.

db.createCollection("orders", {
  "validator": {
    "$jsonSchema": {
      "bsonType": "object",
      "description": "One document for each order.",
      "properties": {
        "_id": {
          "bsonType": "objectId"
        },
        "number": {
          "bsonType": "string"
        }
      }
    }
  }
});

db.createCollection("audit", {
  "validator": {
    "$jsonSchema": {
      "bsonType": "object",
      "properties": {
        "at": {
          "bsonType": "date"
        }
      }
    }
  }
});
