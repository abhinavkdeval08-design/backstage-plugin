// THIS FILE IS GENERATED from openapi.yaml by scripts/generate-openapi.js. Do not edit.
export const spec = {
  "openapi": "3.0.3",
  "info": {
    "title": "runtime-conditions",
    "version": "1",
    "description": "Fulfillment API for the Runtime Conditions Backstage plugin.",
    "license": {
      "name": "MIT"
    }
  },
  "servers": [
    {
      "url": "/"
    }
  ],
  "paths": {
    "/fulfillments": {
      "post": {
        "operationId": "CreateFulfillment",
        "description": "Report resources that fulfill a condition in an environment. Additive, never overwrites.",
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/FulfillmentRecord"
              }
            }
          }
        },
        "responses": {
          "201": {
            "description": "Stored fulfillment.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/FulfillmentRecord"
                }
              }
            }
          },
          "400": {
            "description": "Missing required fields.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Error"
                }
              }
            }
          }
        }
      },
      "get": {
        "operationId": "ListFulfillments",
        "description": "List reported fulfillments, optionally filtered.",
        "parameters": [
          {
            "name": "profileName",
            "in": "query",
            "required": false,
            "schema": {
              "type": "string"
            }
          },
          {
            "name": "condition",
            "in": "query",
            "required": false,
            "schema": {
              "type": "string"
            }
          }
        ],
        "responses": {
          "200": {
            "description": "Matching fulfillments.",
            "content": {
              "application/json": {
                "schema": {
                  "type": "array",
                  "items": {
                    "$ref": "#/components/schemas/FulfillmentRecord"
                  }
                }
              }
            }
          }
        }
      }
    }
  },
  "components": {
    "schemas": {
      "Error": {
        "type": "object",
        "required": [
          "error"
        ],
        "properties": {
          "error": {
            "type": "string"
          }
        }
      },
      "FulfillingAutomation": {
        "type": "object",
        "required": [
          "tool"
        ],
        "properties": {
          "tool": {
            "type": "string"
          },
          "reference": {
            "type": "string"
          }
        }
      },
      "FulfillingResource": {
        "type": "object",
        "required": [
          "kind",
          "provider",
          "reference"
        ],
        "properties": {
          "kind": {
            "type": "string",
            "minLength": 1
          },
          "provider": {
            "type": "string",
            "minLength": 1
          },
          "reference": {
            "type": "string",
            "minLength": 1
          },
          "componentRef": {
            "type": "string"
          },
          "automation": {
            "$ref": "#/components/schemas/FulfillingAutomation"
          }
        }
      },
      "FulfillmentRecord": {
        "type": "object",
        "required": [
          "profileName",
          "condition",
          "environment",
          "resources"
        ],
        "properties": {
          "profileName": {
            "type": "string",
            "minLength": 1
          },
          "profileNamespace": {
            "type": "string"
          },
          "condition": {
            "type": "string",
            "minLength": 1
          },
          "environment": {
            "type": "string",
            "minLength": 1
          },
          "resources": {
            "type": "array",
            "minItems": 1,
            "items": {
              "$ref": "#/components/schemas/FulfillingResource"
            }
          }
        }
      }
    }
  }
} as const;
