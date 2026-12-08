/* @NOTE: <ABSTRACTION> | We have brought together all the common logic to this base class here! */

/* @NOTE: This base class implements the Chain-Of-Responsibility coding pattern for data query tasks */

/* @INFO:
    This class is like an abstract class with 4 protected and abstract methods:

    - beginProcessing(...);
    - finalizeProcessing(...);
    - finalizeProcessingWithError(...);
    - alternateProcessing(...);

    This abstract class will also have 1 protected and final method:

    - skipHandlerProcessing(...);

    This abstract class will also have 2 public and final methods:

    - handle(...);
    - setNextHandler(...);

    This abstract class will have 2 protected methods

    - migrateQueryTask(...);
    - skipHandlerProcessingWithCustomMessage(...);

    This abstract class will have 2 private methods

    - recordFinalizeError(...);
    - withProcessingErrorAsCause(...);

    This abstract class will have 1 protected flag, set by a subclass (e.g. a class field)

    - keepResultOnFinalizeError (default `false`):
        `true`  -> if `finalizeProcessing()` throws, `handle()` still returns the result and passes the failure to
                   `finalizeProcessingWithError()` as the `cause` of a new Error;
        `false` -> if `finalizeProcessing()` throws, that error fails `handle()` and the result is dropped.
*/

/* @HINT: This is the query task handler base/parent class. */

/* @INFO: Used when no skip message is given. An empty message ("") would also match every `new Error()` thrown
   without a message, so any such error would be mistaken for a "skip to the next handler" signal. */
const DEFAULT_SKIP_HANDLER_MESSAGE = "StorageQueryTaskHandler: skip handler processing";

class StorageQueryTaskHandler {
  constructor(skipHandlerErrorMessage = "") {
    /* @INFO 2 private member variables */
    this.message = skipHandlerErrorMessage || DEFAULT_SKIP_HANDLER_MESSAGE;
    this.nextHandler = null;
  }

  setNextHandler(handler) {
    if (handler === this) {
      /* @HINT: A handler that is its own next handler would recurse forever on every skip */
      throw new Error("Cannot set next handler as a handler cannot be its own next handler");
    }

    if (handler instanceof StorageQueryTaskHandler) {
      this.nextHandler = handler;
      return;
    }
    throw new Error(
      "Cannot set next handler as object provided is not a handler"
    );
  }

  async beginProcessing() {
    throw new Error(
      "Implementation needed for [protected] [abstract] method {async} `beginProcessing()`. \r\n\r\n" +
        " > This interface is not available from abstract class."
    );
  }

  skipHandlerProcessing(error) {
    if (this.nextHandler === null) {
      /* @HINT: With no error given, `throw undefined` used to escape `handle()` as a non-Error value */
      throw error instanceof Error ? error : new Error(this.message);
    }
    throw new Error(this.message);
  }

  skipHandlerProcessingWithCustomMessage (message) {
    throw new Error(message);
  }

  async alternateProcessing () {
    throw new Error(
      "Implementation needed for [protected] [abstract] method {async} `alternateProcessing()`. \r\n\r\n" +
        " > This interface is not available from abstract class."
    );
  }

  async finalizeProcessing() {
    throw new Error(
      "Implementation needed for [protected] [abstract] method {async} `finalizeProcessing()`. \r\n\r\n" +
        " > This interface is not available from abstract class."
    );
  }

  async finalizeProcessingWithError() {
    throw new Error(
      "Implementation needed for [protected] [abstract] method {async} `finalizeProcessingWithError()`. \r\n\r\n" +
        " > This interface is not available from abstract class."
    );
  }

  migrateQueryTask (builderOrRequest) {
    this.keepResultOnFinalizeError = false;
    return builderOrRequest;
  }

  async handle (builderOrRequest) {
    let result = null;
    let processingError = null;
    let hasError = false;
    /* @HINT: `true` when the error came from the next handler(s) in the chain, not from this handler */
    let isNextHandlerError = false;

    /* @HINT: Migrated once, so a `migrateQueryTask()` that builds or changes a query does not run 3 times */
    const queryTask = this.migrateQueryTask(builderOrRequest);

    try {
      result = await this.beginProcessing(queryTask);
    } catch (error) {
      hasError = true;
      processingError = error;

      const isSkipSignal = error instanceof Error && error.message === this.message;

      if (isSkipSignal && this.nextHandler !== null) {
        try {
          /* @HINT: Each handler migrates the original (un-migrated) task for itself */
          result = await this.nextHandler.handle(
            builderOrRequest
          );
          hasError = false;
          processingError = null;
        } catch (nextHandlerError) {
          processingError = nextHandlerError;
          isNextHandlerError = true;
        }
      }
    }

    if (!hasError) {
      /* @HINT: Also runs after the next handler produced the result (e.g. a cache handler fills itself on a miss) */
      try {
        await this.finalizeProcessing(queryTask, result);
      } catch (finalizeError) {
        if (this.keepResultOnFinalizeError !== true) {
          /* @HINT: Flag off (the default): the finalize error fails the call and the result is dropped */
          throw finalizeError;
        }

        /* @HINT: Flag on: the result is still returned; the finalize error is recorded as the `cause` of the error
           given to `finalizeProcessingWithError()` */
        await this.recordFinalizeError(builderOrRequest, finalizeError);
      }
      return result;
    }

    await this.finalizeProcessingWithError(builderOrRequest, processingError);

    /* @HINT: If there's no result and we have an error, try to get a result from an alternate process */
    if (
      !isNextHandlerError &&
      processingError instanceof Error &&
      processingError.message === this.message
    ) {
      try {
        return await this.alternateProcessing(queryTask);
      } catch (alternateError) {
        if (processingError !== null && processingError instanceof Error) {
          throw this.withProcessingErrorAsCause(alternateError, processingError);
        }
        throw alternateError;
      }
    }

    throw processingError;
  }

  /* @INFO: [private] Used only when `keepResultOnFinalizeError` is `true`. Hands the finalize failure to
     `finalizeProcessingWithError()` (as the `cause` of a new Error) without failing the call. If that method throws
     too, its error is reported as a process warning, since the result must still be returned. */
  async recordFinalizeError (builderOrRequest, finalizeError) {
    const finalizeFailure = new Error(
      "finalizeProcessing() failed; the result was still returned",
      { cause: finalizeError }
    );

    try {
      await this.finalizeProcessingWithError(builderOrRequest, finalizeFailure);
    } catch (recordingError) {
      if (typeof process !== "undefined" && typeof process.emitWarning === "function") {
        process.emitWarning(
          new Error("finalizeProcessingWithError() failed while recording a finalizeProcessing() error", {
            cause: recordingError
          })
        );
      }
    }
  }

  /* @INFO: [private] When `alternateProcessing()` fails, the error it threw is re-thrown with `processingError`
     (the skip that led to the alternate process) as its `cause`, so neither error is lost:
       - an Error with no `cause` of its own gets `cause` set (non-enumerable, like `new Error(msg, { cause })`),
         and keeps its type, message and stack;
       - an Error that already has a `cause`, or a thrown non-Error value, is wrapped in an `AggregateError`
         whose `errors` holds it (with its own `cause` intact) and whose `cause` is `processingError`. */
  withProcessingErrorAsCause (alternateError, processingError) {
    if (alternateError instanceof Error && alternateError.cause === undefined) {
      Object.defineProperty(alternateError, "cause", {
        value: processingError,
        writable: true,
        configurable: true,
        enumerable: false
      });
      return alternateError;
    }

    const alternateMessage = alternateError instanceof Error
      ? alternateError.message
      : String(alternateError);

    return new AggregateError(
      [alternateError],
      `alternateProcessing() failed: ${alternateMessage}`,
      { cause: processingError }
    );
  }
}

module.exports = StorageQueryTaskHandler;
