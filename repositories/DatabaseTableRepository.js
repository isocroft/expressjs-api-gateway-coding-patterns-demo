const StorageQueryHandlersManager = require("./StorageQueryHandlersManager");
const { isEmpty } = require("../helpers");

/* @NOTE: <DEPENDENCIES> | Implicit dependencies can often lead to tight coupling but not always! */

/* @HINT: This is a database table repository base class. */
/* @INFO: This class makes use of the knex query builder for NodeJS */

/* @INFO: Subclasses provide:
    - `get table()`        -> the table name;
    - `get queryBuilder()` -> a knex query builder for that table (e.g. `return knex(this.table);`).
   Every method below clones the builder before adding to it, so a subclass that returns the same builder
   object each time never collects clauses from earlier queries. */

/**
 * `"id"` -> `["id"]`; empty or missing -> `["*"]`
 *
 * @param {String | Array<String>} columnsToFetch
 *
 * @returns {Array<String>}
 */
const normalizeColumns = (columnsToFetch) => {
  if (typeof columnsToFetch === "string" && columnsToFetch.length > 0) {
    return [columnsToFetch];
  }

  return Array.isArray(columnsToFetch) && columnsToFetch.length > 0
    ? columnsToFetch
    : ["*"];
};

/**
 * @param {*} conflictColumn
 *
 * @returns {Boolean}
 */
const isConflictTarget = (conflictColumn) => {
  return (
    (typeof conflictColumn === "string" && conflictColumn.length > 0) ||
    (Array.isArray(conflictColumn) &&
      conflictColumn.length > 0 &&
      conflictColumn.every((column) => typeof column === "string"))
  );
};

class DatabaseTableRepository {
  constructor(queryHandlers = []) {
    /* @NOTE: <COMPOSITION> | Composition can also lead to tight coupling! */
    /* @NOTE: Tight coupling (and tight cohesion) here: will allow temporarily */
    /* @INFO: `StorageQueryHandlersManager` is a concrete class so we  don't extend it, we compose around it */
    this.queryManager = new StorageQueryHandlersManager(queryHandlers);
  }

  get table() {
    throw new Error("table name value is not available from abstract class");
  }

  get queryBuilder() {
    throw new Error(
      "query builder object is not available from abstract class"
    );
  }

  set newRootHandler(rootHandler) {
    this.queryManager.swapRootHandler(rootHandler);
  }

  /* @INFO: Adds `ON CONFLICT (...)` for a column name or a list of column names (composite unique key) */
  whenConflict(queryBuilder, conflictColumn = undefined) {
    /* @CHECK: https://github.com/knex/knex/issues/3018#issuecomment-458781094/ */
    return isConflictTarget(conflictColumn)
      ? queryBuilder.onConflict(conflictColumn)
      : queryBuilder;
  }

  /* @INFO: Expects the builder returned by `whenConflict()` with a conflict target: knex only has `.merge()`
     after `.onConflict()` */
  merge(queryBuilder, columnsToMerge = []) {
    /* @CHECK: https://github.com/knex/knex/issues/3018#issuecomment-458781094/ */
    return Array.isArray(columnsToMerge) && columnsToMerge.length > 0
      ? queryBuilder.merge(columnsToMerge)
      : queryBuilder.merge();
  }

  addWhereClauses(queryBuilder, whereClausesCallback = undefined) {
    /* @CHECK: https://github.com/knex/knex/issues/3018#issuecomment-458781094/ */
    return typeof whereClausesCallback === "function"
      ? queryBuilder.where(whereClausesCallback)
      : queryBuilder;
  }

  async fetchAll(columnsToFetch = ["*"], whereClausesCallback = undefined) {
    /* @CHECK: https://github.com/knex/knex/issues/3018#issuecomment-458781094/ */
    const queryBuilder = this.queryBuilder.clone();

    return this.queryManager.execute(
      this.addWhereClauses(queryBuilder, whereClausesCallback)
        .select(...normalizeColumns(columnsToFetch))
    );
  }

  /* @INFO: `rowsToUpdate` is the column values to set. A where clause is required: without one, every row in the
     table would be updated. */
  async modify(
    columnsToFetch = ["*"],
    whereClausesCallback = undefined,
    rowsToUpdate = {}
  ) {
    /* @CHECK: https://github.com/knex/knex/issues/3018#issuecomment-458781094/ */
    if (isEmpty(rowsToUpdate)) {
      throw new Error("Cannot proceed: No rows to update found");
    }

    if (typeof whereClausesCallback !== "function") {
      throw new Error("Cannot proceed: A where clause is required to update rows");
    }

    const queryBuilder = this.queryBuilder.clone();

    return this.queryManager.execute(
      this.addWhereClauses(queryBuilder, whereClausesCallback)
        .update(rowsToUpdate, normalizeColumns(columnsToFetch))
    );
  }

  async fetchFirst() {
    /* @CHECK: https://github.com/knex/knex/issues/3018#issuecomment-458781094/ */
    const queryBuilder = this.queryBuilder.clone();

    return this.queryManager.execute(queryBuilder.first());
  }

  async fetchFirstWhere(whereClausesCallback = undefined) {
    /* @CHECK: https://github.com/knex/knex/issues/3018#issuecomment-458781094/ */
    const queryBuilder = this.queryBuilder.clone();

    return this.queryManager.execute(
      this.addWhereClauses(queryBuilder, whereClausesCallback).first()
    );
  }

  /* @INFO: INSERT ... ON CONFLICT (conflictColumn) DO UPDATE (merge). With no conflict target given, it is a plain
     INSERT (knex has no `.merge()` without `.onConflict()`). */
  async keepWhenConflict(
    rowsToInsert = [],
    conflictColumn = "id",
    columnsToMerge = []
  ) {
    /* @CHECK: https://github.com/knex/knex/issues/3018#issuecomment-458781094/ */
    const rows = Array.isArray(rowsToInsert) ? rowsToInsert : [rowsToInsert];

    if (rows.length === 0 || rows.some((row) => isEmpty(row))) {
      throw new Error("Cannot proceed: No rows to insert found");
    }

    const insertQuery = this.queryBuilder
      .clone()
      .insert(rows.length === 1 ? rows[0] : rows);

    return this.queryManager.execute(
      isConflictTarget(conflictColumn)
        ? this.merge(this.whenConflict(insertQuery, conflictColumn), columnsToMerge)
        : insertQuery
    );
  }
}

module.exports = DatabaseTableRepository;
