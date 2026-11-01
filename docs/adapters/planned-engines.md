# Planned engine adapters

These engines currently appear in the product catalog but do not have a working API adapter. `supported: false` is intentional; do not expose their connection flow as ready or reuse another engine's UI without an implementation plan.

| Engine | Intended model | Current status |
|---|---|---|
| Oracle | Relational | Catalog only |
| Microsoft SQL Server | Relational | Catalog only |
| Snowflake | Warehouse | Catalog only |
| Databricks | Warehouse/lakehouse | Catalog only |
| IBM Db2 | Relational | Catalog only |
| Apache Cassandra | Wide-column | Catalog only |

When an adapter is started, add a dedicated guide documenting connection requirements, native resource semantics, operations/capabilities, permissions, lifecycle safety, and UI navigation before marking it supported.
