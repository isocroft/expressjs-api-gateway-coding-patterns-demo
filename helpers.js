const crypto = require("crypto");

/**
 * Resolves after the given number of milliseconds.
 *
 * @param {Number} durationMilliSeconds
 *
 * @returns {Promise<void>}
 *
 * @see https://davidwalsh.name/waitfortime/
 */
const sleepFor = (durationMilliSeconds = 10) => {
  return new Promise((resolve) => setTimeout(resolve, durationMilliSeconds));
};

/**
 * Polls `conditionCallback` (sync or async) until it returns a truthy value, then resolves with that value.
 * Rejects with `timeoutError` (or a default Error) when the condition is not met before the timeout.
 *
 * @param {Function} conditionCallback
 * @param {Number} pollIntervalMilliSeconds
 * @param {Number} timeoutAfterMilliSeconds
 * @param {Error} [timeoutError] - error to reject with on timeout (replaces the old, unreachable `orThrow()`)
 *
 * @returns {Promise<*>}
 *
 * @see https://davidwalsh.name/waitfor/
 */
const waitFor = async (
  conditionCallback,
  pollIntervalMilliSeconds = 50,
  timeoutAfterMilliSeconds = 3000,
  timeoutError = new Error("Condition not met before timeout")
) => {
  const timeoutThresholdMilliseconds =
    Date.now() +
    (typeof timeoutAfterMilliSeconds === "number" && timeoutAfterMilliSeconds > 0
      ? timeoutAfterMilliSeconds
      : 0);

  /* @NOTE: the condition is always checked at least once, even with a timeout of 0 */
  while (true) {
    const result = await conditionCallback();

    if (result) {
      return result;
    }

    if (Date.now() >= timeoutThresholdMilliseconds) {
      throw timeoutError;
    }

    await sleepFor(pollIntervalMilliSeconds);
  }
};

/* @INFO: `String.fromCharCode(...hugeArray)` overflows the call stack, so char codes are converted in chunks */
const CHAR_CODE_CHUNK_SIZE = 0x2000;

/**
 * @param {ArrayLike<Number>} charCodes
 *
 * @returns {String}
 */
const charCodesToString = (charCodes) => {
  let result = "";

  for (let start = 0; start < charCodes.length; start += CHAR_CODE_CHUNK_SIZE) {
    result += String.fromCharCode.apply(
      null,
      Array.prototype.slice.call(charCodes, start, start + CHAR_CODE_CHUNK_SIZE)
    );
  }

  return result;
};

/**
 * Packs bytes two per UTF-16 character (big-endian), e.g. to carry binary data inside JSON.
 * @NOTE: an odd number of bytes is padded with one 0x00 byte, so `unpack()` returns that extra trailing byte.
 *
 * @param {Uint8Array | Array<Number>} bytes
 *
 * @return {String}
 *
 * @see https://stegriff.co.uk/upblog/bit-packing-binary-in-javascript-and-json/
 */
const pack = (bytes = []) => {
  const characters = [];

  for (let count = 0, bytesLength = bytes.length; count < bytesLength; count += 2) {
    const highByte = bytes[count] & 0xff;
    const lowByte = count + 1 < bytesLength ? bytes[count + 1] & 0xff : 0;

    characters.push((highByte << 8) | lowByte);
  }

  return charCodesToString(characters);
};

/**
 * Reverses `pack()`.
 *
 * @param {String} utf16EncodedString
 *
 * @return {Array<Number>}
 *
 * @see https://stegriff.co.uk/upblog/bit-packing-binary-in-javascript-and-json/
 */
const unpack = (utf16EncodedString = "") => {
  const bytes = [];

  for (
    let count = 0, binaryStringLength = utf16EncodedString.length;
    count < binaryStringLength;
    count++
  ) {
    const character = utf16EncodedString.charCodeAt(count);
    bytes.push(character >>> 8, character & 0xff);
  }

  return bytes;
};

/**
 * Turn a string to camel case
 *
 * @USAGE: "user-id", "user_id", "user id" -> "userId"
 *
 * @param {String} text
 *
 * @returns {String}
 */
const camelCaseify = (text) => {
  return text.replace(/[\W_]+(.)/g, (_, chr) => chr.toUpperCase());
};

/**
 * `true` for null/undefined/primitives, empty arrays, empty Maps/Sets and objects with no own enumerable keys.
 *
 * @param {*} objectValue
 *
 * @returns {Boolean}
 */
const isEmpty = (objectValue) => {
  if (!objectValue || typeof objectValue !== "object") {
    return true;
  }

  if (Array.isArray(objectValue) || ArrayBuffer.isView(objectValue)) {
    return objectValue.length === 0;
  }

  if (objectValue instanceof Map || objectValue instanceof Set) {
    return objectValue.size === 0;
  }

  return Object.keys(objectValue).length === 0;
};

/* @INFO: Node's built-in WHATWG encoders replace the old hand-written UTF-8 codec (StringReader, StringEncoder,
   StringDecoder). Lone surrogates are written as U+FFFD and invalid UTF-8 bytes are read as U+FFFD. */
const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8");

/**
 * UTF-8 bytes -> JavaScript (UTF-16) string
 *
 * @param {Uint8Array} bytesArray
 *
 * @returns {String}
 */
const convertBytesArrayToBinaryString = (bytesArray) => {
  return utf8Decoder.decode(bytesArray);
};

/**
 * JavaScript (UTF-16) string -> UTF-8 bytes
 *
 * @param {String} rawBinaryString
 *
 * @returns {Uint8Array}
 */
const convertBinaryStringToBytesArray = (rawBinaryString) => {
  return utf8Encoder.encode(rawBinaryString);
};

/*
 * @INFO: AES-256-OCB (authenticated encryption)
 *   - key: 32 random bytes from the `HELPERS_ENCRYPTION_KEY` environment variable, as 64 hex characters or base64
 *     (e.g. `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`). Never hard-code it.
 *   - nonce: 12 fresh random bytes for every message (OCB allows 1-15 bytes; reusing one breaks OCB).
 *   - output: base64 of [nonce (12 bytes) | auth tag (16 bytes) | ciphertext]
 */
const ENCRYPTION_ALGORITHM = "aes-256-ocb";
const NONCE_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

let cachedEncryptionKey = null;

/**
 * Read lazily, so importing this file never throws when the variable is not set.
 *
 * @returns {Buffer}
 */
const getEncryptionKey = () => {
  if (cachedEncryptionKey) {
    return cachedEncryptionKey;
  }

  const rawKey = (process.env.HELPERS_ENCRYPTION_KEY || "").trim();
  const key = /^[0-9a-f]{64}$/i.test(rawKey)
    ? Buffer.from(rawKey, "hex")
    : Buffer.from(rawKey, "base64");

  if (key.length !== 32) {
    throw new Error(
      "HELPERS_ENCRYPTION_KEY must be 32 random bytes, written as 64 hex characters or base64"
    );
  }

  cachedEncryptionKey = key;
  return key;
};

/**
 * @param {String | Buffer} plainData
 * @param {String} sourceEncoding - encoding of `plainData` when it is a string
 * @param {Buffer} [key] - 32-byte key; defaults to the `HELPERS_ENCRYPTION_KEY` key
 *
 * @returns {String} base64
 */
const encryptData = (plainData, sourceEncoding = "utf8", key = getEncryptionKey()) => {
  const nonce = crypto.randomBytes(NONCE_LENGTH);
  const cipher = crypto.createCipheriv(ENCRYPTION_ALGORITHM, key, nonce, {
    authTagLength: AUTH_TAG_LENGTH
  });
  const plainBuffer = Buffer.isBuffer(plainData)
    ? plainData
    : Buffer.from(String(plainData), sourceEncoding);
  const cipherText = Buffer.concat([cipher.update(plainBuffer), cipher.final()]);

  return Buffer.concat([nonce, cipher.getAuthTag(), cipherText]).toString("base64");
};

/**
 * Throws if the data was tampered with, encrypted with another key or is not in `encryptData()`'s format.
 *
 * @param {Buffer | String} encryptedData - base64 string, or the raw bytes it decodes to
 * @param {String} outputEncoding - encoding of the returned string
 * @param {Buffer} [key] - 32-byte key; defaults to the `HELPERS_ENCRYPTION_KEY` key
 *
 * @returns {String}
 */
const decryptData = (encryptedData, outputEncoding = "utf8", key = getEncryptionKey()) => {
  const buffer = Buffer.isBuffer(encryptedData)
    ? encryptedData
    : Buffer.from(String(encryptedData), "base64");

  if (buffer.length < NONCE_LENGTH + AUTH_TAG_LENGTH) {
    throw new Error("Encrypted data is too short");
  }

  const nonce = buffer.subarray(0, NONCE_LENGTH);
  const authTag = buffer.subarray(NONCE_LENGTH, NONCE_LENGTH + AUTH_TAG_LENGTH);
  const cipherText = buffer.subarray(NONCE_LENGTH + AUTH_TAG_LENGTH);

  const decipher = crypto.createDecipheriv(ENCRYPTION_ALGORITHM, key, nonce, {
    authTagLength: AUTH_TAG_LENGTH
  });
  decipher.setAuthTag(authTag);

  return Buffer.concat([decipher.update(cipherText), decipher.final()]).toString(outputEncoding);
};

/*
 *  The MurmurHash3 algorithm was created by Austin Appleby.  This JavaScript port was authored
 *  by whitequark (based on Java port by Yonik Seeley) and is placed into the public domain.
 *  The author hereby disclaims copyright to this source code.
 *
 *  This produces exactly the same hash values as the final C++ version of MurmurHash3 and
 *  is thus suitable for producing the same hash values across platforms.
 *
 *  There are two versions of this hash implementation. First interprets the string as a
 *  sequence of bytes, ignoring most significant byte of each codepoint. The second one
 *  interprets the string as a UTF-16 codepoint sequence, and appends each 16-bit codepoint
 *  to the hash independently. The latter mode was not written to be compatible with
 *  any other implementation, but it should offer better performance for JavaScript-only
 *  applications.
 *
 *  @NOTE: `hashBytes` now takes a byte array (e.g. the UTF-8 bytes of a string) instead of a string, so no
 *  part of a non-ASCII character is dropped. For ASCII strings the result is unchanged.
 *
 *  @CHECK: http://github.com/whitequark/murmurhash3-js for future updates to this file.
 */

const MurmurHash3 = {
  mul32: function (m, n) {
    const nlo = n & 0xffff;
    const nhi = n - nlo;
    return (((nhi * m) | 0) + ((nlo * m) | 0)) | 0;
  },

  /**
   * @param {Uint8Array | Array<Number>} data
   * @param {Number} len
   * @param {Number} seed
   */
  hashBytes: function (data, len, seed) {
    const c1 = 0xcc9e2d51;
    const c2 = 0x1b873593;

    let h1 = seed;
    let k1 = 0;
    const roundedEnd = len & ~0x3;

    for (let i = 0; i < roundedEnd; i += 4) {
      k1 =
        (data[i] & 0xff) |
        ((data[i + 1] & 0xff) << 8) |
        ((data[i + 2] & 0xff) << 16) |
        ((data[i + 3] & 0xff) << 24);

      k1 = this.mul32(k1, c1);
      k1 = ((k1 & 0x1ffff) << 15) | (k1 >>> 17); // ROTL32(k1,15);
      k1 = this.mul32(k1, c2);

      h1 ^= k1;
      h1 = ((h1 & 0x7ffff) << 13) | (h1 >>> 19); // ROTL32(h1,13);
      h1 = (h1 * 5 + 0xe6546b64) | 0;
    }

    k1 = 0;

    switch (len % 4) {
      case 3:
        k1 = (data[roundedEnd + 2] & 0xff) << 16;
      // fallthrough
      case 2:
        k1 |= (data[roundedEnd + 1] & 0xff) << 8;
      // fallthrough
      case 1:
        k1 |= data[roundedEnd] & 0xff;
        k1 = this.mul32(k1, c1);
        k1 = ((k1 & 0x1ffff) << 15) | (k1 >>> 17); // ROTL32(k1,15);
        k1 = this.mul32(k1, c2);
        h1 ^= k1;
        break;
      default:
        k1 = 0;
    }

    // finalization
    h1 ^= len;

    // fmix(h1);
    h1 ^= h1 >>> 16;
    h1 = this.mul32(h1, 0x85ebca6b);
    h1 ^= h1 >>> 13;
    h1 = this.mul32(h1, 0xc2b2ae35);
    h1 ^= h1 >>> 16;

    return h1;
  },

  /**
   * @param {String} data
   * @param {Number} len
   * @param {Number} seed
   */
  hashString: function (data, len, seed) {
    const c1 = 0xcc9e2d51;
    const c2 = 0x1b873593;

    let h1 = seed;
    let k1 = 0;
    const roundedEnd = len & ~0x1;

    for (let i = 0; i < roundedEnd; i += 2) {
      k1 = data.charCodeAt(i) | (data.charCodeAt(i + 1) << 16);

      k1 = this.mul32(k1, c1);
      k1 = ((k1 & 0x1ffff) << 15) | (k1 >>> 17); // ROTL32(k1,15);
      k1 = this.mul32(k1, c2);

      h1 ^= k1;
      h1 = ((h1 & 0x7ffff) << 13) | (h1 >>> 19); // ROTL32(h1,13);
      h1 = (h1 * 5 + 0xe6546b64) | 0;
    }

    if (len % 2 === 1) {
      k1 = data.charCodeAt(roundedEnd);
      k1 = this.mul32(k1, c1);
      k1 = ((k1 & 0x1ffff) << 15) | (k1 >>> 17); // ROTL32(k1,15);
      k1 = this.mul32(k1, c2);
      h1 ^= k1;
    }

    // finalization
    h1 ^= len << 1;

    // fmix(h1);
    h1 ^= h1 >>> 16;
    h1 = this.mul32(h1, 0x85ebca6b);
    h1 ^= h1 >>> 13;
    h1 = this.mul32(h1, 0xc2b2ae35);
    h1 ^= h1 >>> 16;

    return h1;
  }
};

/**
 * MurmurHash3 (32-bit, seed 150) of the string's UTF-8 bytes, as hex.
 * (The old `% 262144263494052048758001` was dropped: that number is beyond exact JavaScript precision and never
 * changed a 32-bit value.)
 *
 * @param {String} data
 *
 * @returns {String}
 */
const murmurHash = (data) => {
  const bytes = utf8Encoder.encode(String(data));
  const hash = MurmurHash3.hashBytes(bytes, bytes.length, 150);

  return Math.abs(hash).toString(16);
};

module.exports = {
  encryptData,
  decryptData,
  camelCaseify,
  pack,
  unpack,
  isEmpty,
  waitFor,
  sleepFor,
  murmurHash,
  convertBytesArrayToBinaryString,
  convertBinaryStringToBytesArray
};
