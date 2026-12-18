# One table for centres, shelters, inventory, reservations and deliveries.
# Reservations use conditional writes / transactions so stock can't be oversold.
resource "aws_dynamodb_table" "main" {
  name                        = "blanketrun"
  billing_mode                = "PAY_PER_REQUEST"
  hash_key                    = "pk"
  range_key                   = "sk"
  deletion_protection_enabled = true

  attribute {
    name = "pk"
    type = "S"
  }
  attribute {
    name = "sk"
    type = "S"
  }
  attribute {
    name = "gsi1pk"
    type = "S"
  }
  attribute {
    name = "gsi1sk"
    type = "S"
  }

  global_secondary_index {
    name            = "gsi1"
    hash_key        = "gsi1pk"
    range_key       = "gsi1sk"
    projection_type = "ALL"
  }

  # Change feed for live updates and event processing.
  stream_enabled   = true
  stream_view_type = "NEW_AND_OLD_IMAGES"

  # Cleans up old items eventually. Not precise enough for reservation expiry.
  ttl {
    attribute_name = "ttl"
    enabled        = true
  }

  point_in_time_recovery {
    enabled = true
  }
}
