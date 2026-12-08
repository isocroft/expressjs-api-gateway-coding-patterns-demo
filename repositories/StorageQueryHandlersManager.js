const StorageQueryTaskHandler = require("../query-handlers/StorageQueryTaskHandler");

/* @HINT: This is a storage query manager for all data access and storage needs of a data repository. */

/* @INFO: Handlers are chained in the order given (e.g. [cache, view, database]). An entry that is `null` or
   `undefined` is a handler left out on purpose (e.g. no Redis in this environment) and is skipped, so the
   handlers around it are linked to each other directly. */
class StorageQueryHandlersManager {
  constructor(storageQueryHandlers = []) {
    if (!Array.isArray(storageQueryHandlers)) {
      throw new Error("Cannot proceed: storage query task handlers must be given as an array");
    }

    const queryTaskHandlers = storageQueryHandlers.filter(
      (handler) => handler !== null && handler !== undefined
    );
    const totalCount = queryTaskHandlers.length;

    if (totalCount === 0) {
      throw new Error("Cannot proceed: No storage query task handlers found");
    }

    queryTaskHandlers.forEach((handler, index) => {
      if (!(handler instanceof StorageQueryTaskHandler)) {
        throw new Error(
          `Cannot proceed: storage query task handler at position ${index} is not a handler`
        );
      }
    });

    if (new Set(queryTaskHandlers).size !== totalCount) {
      /* @HINT: The same handler twice would link the chain back on itself (A -> B -> A -> ...) */
      throw new Error("Cannot proceed: the same storage query task handler was given more than once");
    }

    for (let count = 0; count + 1 < totalCount; count++) {
      const previousQueryTaskHandler = queryTaskHandlers[count];
      const nextQueryTaskHandler = queryTaskHandlers[count + 1];

      previousQueryTaskHandler.setNextHandler(nextQueryTaskHandler);
    }

    /* @HINT: The last handler may still point at a handler from an earlier chain; it must end this one */
    queryTaskHandlers[totalCount - 1].nextHandler = null;

    const [rootTaskHandler] = queryTaskHandlers;

    this.rootTaskHandler = rootTaskHandler;
  }

  async execute(queryTask) {
    return this.rootTaskHandler.handle(
      queryTask
    );
  }

  /* @INFO: Puts `newRootTaskHandler` in front of the current chain (the former root becomes its next handler) */
  swapRootHandler(newRootTaskHandler) {
    if (!(newRootTaskHandler instanceof StorageQueryTaskHandler)) {
      throw new Error(
        "Cannot proceed: root handler not swappable as object provided isn't a handler"
      );
    }

    if (this.hasHandler(newRootTaskHandler)) {
      /* @HINT: A handler already in the chain would link the chain back on itself */
      throw new Error(
        "Cannot proceed: root handler not swappable as the handler provided is already in the chain"
      );
    }

    const formerRootTaskHandler = this.rootTaskHandler;

    newRootTaskHandler.setNextHandler(formerRootTaskHandler);
    this.rootTaskHandler = newRootTaskHandler;
  }

  /* @INFO: [private] `true` if `handler` is anywhere in the current chain */
  hasHandler(handler) {
    for (
      let current = this.rootTaskHandler;
      current !== null && current !== undefined;
      current = current.nextHandler
    ) {
      if (current === handler) {
        return true;
      }
    }

    return false;
  }
}

module.exports = StorageQueryHandlersManager;
