// Shop documents
//
// Orders as documents.
//
// The document store of the shop.
// It holds "orders" and C:\data paths.
//
// For mongosh, the MongoDB Shell: mongosh <connection string> <this file>.

db.getSiblingDB("crm").createCollection("customers", {
  "validator": {
    "$jsonSchema": {
      "bsonType": "object",
      "properties": {
        "email": {
          "bsonType": "string"
        }
      }
    }
  }
});
db.getSiblingDB("crm").getCollection("customers").createIndex({"email":1}, {"name":"customers_email","unique":true});

db.createCollection("events", {
  "validator": {
    "$jsonSchema": {
      "description": "Any documents."
    }
  }
});

db.createCollection("order-summary", {
  "validator": {
    "$jsonSchema": {
      "bsonType": "object",
      "properties": {
        "total": {
          "bsonType": "decimal"
        }
      }
    }
  }
});

db.createCollection("orders", {
  "validator": {
    "$jsonSchema": {
      "bsonType": "object",
      "title": "Orders",
      "description": "One document for each order.",
      "required": [
        "number",
        "status"
      ],
      "properties": {
        "_id": {
          "bsonType": "objectId"
        },
        "number": {
          "bsonType": "string",
          "description": "The number, such as \"A-1\"."
        },
        "status": {
          "enum": [
            "pending",
            "paid"
          ]
        },
        "total": {
          "bsonType": "decimal"
        },
        "note": {
          "bsonType": [
            "string",
            "null"
          ],
          "title": "Note"
        },
        "customer": {
          "bsonType": "object",
          "description": "Who ordered.",
          "required": [
            "name"
          ],
          "properties": {
            "name": {
              "bsonType": "string"
            },
            "email": {
              "bsonType": "string"
            },
            "address": {
              "bsonType": "object",
              "properties": {
                "city": {
                  "bsonType": "string"
                },
                "geo": {
                  "bsonType": "object",
                  "description": "A GeoJSON point."
                }
              }
            }
          }
        },
        "lines": {
          "bsonType": "array",
          "description": "What was ordered.",
          "items": {
            "bsonType": "object",
            "description": "A line.",
            "required": [
              "sku"
            ],
            "properties": {
              "sku": {
                "bsonType": "string"
              },
              "quantity": {
                "bsonType": "int"
              }
            }
          }
        },
        "tags": {
          "bsonType": "array",
          "items": {
            "bsonType": [
              "string",
              "null"
            ]
          }
        },
        "matrix": {
          "bsonType": "array",
          "items": {
            "bsonType": "array",
            "items": {
              "bsonType": "double"
            }
          }
        },
        "legacy": {},
        "code": {
          "bsonType": "string"
        },
        "created": {
          "bsonType": "date"
        },
        "weight": {
          "bsonType": "double"
        },
        "views": {
          "bsonType": "long"
        },
        "count": {
          "bsonType": "int"
        },
        "place": {
          "bsonType": "array",
          "items": {
            "bsonType": "double"
          }
        }
      }
    }
  }
});
db.getCollection("orders").createIndex({"code":1}, {"unique":true});
db.getCollection("orders").createIndex({"number":1,"status":1}, {"name":"orders_number_status","unique":true});
db.getCollection("orders").createIndex({"status":1,"created":-1}, {"name":"orders_status_created"});
db.getCollection("orders").createIndex({"customer.address.city":1,"lines.sku":1}, {"name":"orders_city_sku"});
db.getCollection("orders").createIndex({"customer.address.geo":"2dsphere"});
db.getCollection("orders").createIndex({"note":"text"}, {"name":"orders_note_text"});
db.getCollection("orders").createIndex({"customer.email":"hashed"});
db.getCollection("orders").createIndex({"place":"2d"}, {"name":"orders_place"});

db.createCollection("samples", {
  "validator": {
    "$jsonSchema": {
      "bsonType": "object",
      "properties": {
        "value": {
          "bsonType": "string"
        }
      }
    }
  }
});

db.createCollection("values", {
  "validator": {
    "$jsonSchema": {
      "bsonType": "object",
      "properties": {
        "data": {
          "bsonType": "binData"
        },
        "flag": {
          "bsonType": "bool"
        },
        "nothing": {
          "bsonType": "null"
        },
        "pattern": {
          "bsonType": "regex"
        },
        "code": {
          "bsonType": "javascript"
        },
        "at": {
          "bsonType": "timestamp"
        },
        "low": {
          "bsonType": "minKey"
        },
        "high": {
          "bsonType": "maxKey"
        }
      }
    }
  }
});

db.getCollection("orders").insertMany(EJSON.deserialize([
  {
    "_id": {
      "$oid": "65f000000000000000000001"
    },
    "code": "C1",
    "count": {
      "$numberInt": "3"
    },
    "number": "A-1",
    "status": "pending",
    "total": {
      "$numberDecimal": "9.5"
    },
    "views": {
      "$numberLong": "7"
    },
    "weight": {
      "$numberDouble": "2"
    }
  },
  {
    "code": "C2",
    "created": {
      "$date": "2026-10-05T10:00:00.000Z"
    },
    "note": "it's \"quoted\"",
    "number": "A-2",
    "status": "paid",
    "total": {
      "$numberDecimal": "12.25"
    }
  }
], { relaxed: false }));
