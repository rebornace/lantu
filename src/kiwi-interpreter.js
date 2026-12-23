/* Kiwi messages decoded and encoded by walking their schema at run time.
   A .fig file carries its own schema in the first chunk of its canvas, and
   the schema library this stands in for (kiwi-schema) turns a schema into
   JavaScript source and runs it with new Function. That was code made from an
   uploaded file and run in the page — and the Content-Security-Policy of the
   page forbids it. Reading by the schema needs no code to be made: each field
   is read exactly as the generated reader would have read it, so the result
   is the same object. The primitives are the library's own ByteBuffer.

   Only what the Figma importer asks of a compiled schema is here: the enum
   tables and, for every struct and message, a decoder and an encoder. */
import { ByteBuffer } from "../node_modules/kiwi-schema/kiwi-esm.js";

var READERS = {
  bool: function (bb) { return !!bb.readByte(); },
  byte: function (bb) { return bb.readByte(); },
  int: function (bb) { return bb.readVarInt(); },
  uint: function (bb) { return bb.readVarUint(); },
  float: function (bb) { return bb.readVarFloat(); },
  string: function (bb) { return bb.readString(); },
  int64: function (bb) { return bb.readVarInt64(); },
  uint64: function (bb) { return bb.readVarUint64(); }
};

var WRITERS = {
  bool: function (bb, value) { bb.writeByte(value); },
  byte: function (bb, value) { bb.writeByte(value); },
  int: function (bb, value) { bb.writeVarInt(value); },
  uint: function (bb, value) { bb.writeVarUint(value); },
  float: function (bb, value) { bb.writeVarFloat(value); },
  string: function (bb, value) { bb.writeString(value); },
  int64: function (bb, value) { bb.writeVarInt64(value); },
  uint64: function (bb, value) { bb.writeVarUint64(value); }
};

var own = function (object, key) { return Object.prototype.hasOwnProperty.call(object, key); };

function definitionOf(field, definitions) {
  var type = definitions.get(field.type);
  if (!type) throw new Error("Invalid type " + JSON.stringify(field.type) + " for field " + JSON.stringify(field.name));
  return type;
}

/* How one value of a field's type is read and written: a primitive, an enum
   looked up by its number, or another struct or message. A nested record is
   looked up in the compiled table when it is read, as the generated reader
   does, so the order of the definitions doesn't matter. */
function readerFor(field, definitions, compiled) {
  if (own(READERS, field.type)) return READERS[field.type];
  var type = definitionOf(field, definitions);
  if (type.kind === "ENUM") {
    var enumKey = type.name;
    return function (bb) { return compiled[enumKey][bb.readVarUint()]; };
  }
  var decodeKey = "decode" + type.name;
  return function (bb) { return compiled[decodeKey](bb); };
}

function writerFor(field, definitions, compiled) {
  if (own(WRITERS, field.type)) return WRITERS[field.type];
  var type = definitionOf(field, definitions);
  if (type.kind === "ENUM") {
    var enumKey = type.name;
    return function (bb, value) {
      var encoded = compiled[enumKey][value];
      if (encoded === void 0) throw new Error("Invalid value " + JSON.stringify(value) + " for enum " + enumKey);
      bb.writeVarUint(encoded);
    };
  }
  var encodeKey = "encode" + type.name;
  return function (bb, value) { compiled[encodeKey](value, bb); };
}

/* One field of a struct or message. */
function readField(field, read, bb, result) {
  if (field.isArray) {
    if (field.type === "byte") {
      var bytes = bb.readByteArray();
      if (!field.isDeprecated) result[field.name] = bytes;
      return;
    }
    var length = bb.readVarUint();
    if (field.isDeprecated) {
      while (length-- > 0) read(bb);
      return;
    }
    var values = Array(length);
    for (var i = 0; i < length; i += 1) values[i] = read(bb);
    result[field.name] = values;
    return;
  }
  var one = read(bb);
  if (!field.isDeprecated) result[field.name] = one;
}

function makeDecoder(definition, readers, fieldsByValue) {
  var fields = definition.fields;
  if (definition.kind !== "MESSAGE") {
    /* a struct: its fields follow one another, every one of them */
    return function (input) {
      var bb = input instanceof ByteBuffer ? input : new ByteBuffer(input);
      var result = {};
      for (var i = 0; i < fields.length; i += 1) readField(fields[i], readers[i], bb, result);
      return result;
    };
  }
  /* a message: each field opens with its number, and 0 closes it */
  return function (input) {
    var bb = input instanceof ByteBuffer ? input : new ByteBuffer(input);
    var result = {};
    for (;;) {
      var number = bb.readVarUint();
      if (number === 0) return result;
      /* two fields of one number: the first is the one answered, as a switch reads it */
      var at = fieldsByValue.get(number);
      if (at === undefined) throw new Error("Attempted to parse invalid message");
      readField(fields[at], readers[at], bb, result);
    }
  };
}

function makeEncoder(definition, writers) {
  var fields = definition.fields;
  var isMessage = definition.kind === "MESSAGE";
  return function (message, input) {
    var isTopLevel = !input;
    var bb = isTopLevel ? new ByteBuffer() : input;
    for (var i = 0; i < fields.length; i += 1) {
      var field = fields[i];
      var write = writers[i];
      if (field.isDeprecated) continue;
      var value = message[field.name];
      if (value != null) {
        if (isMessage) bb.writeVarUint(field.value);
        if (field.isArray) {
          if (field.type === "byte") {
            bb.writeByteArray(value);
          } else {
            bb.writeVarUint(value.length);
            for (var j = 0; j < value.length; j += 1) write(bb, value[j]);
          }
        } else {
          write(bb, value);
        }
      } else if (!isMessage) {
        throw new Error("Missing required field " + JSON.stringify(field.name));
      }
    }
    if (isMessage) bb.writeVarUint(0);
    if (isTopLevel) return bb.toUint8Array();
  };
}

/* The same shape the library returns: { ByteBuffer, <enum name>, decode<X>,
   encode<X> }, with a function for every struct and message. The object has no
   prototype, so no name of the schema can stand in for a property of Object. */
export function compileSchema(schema) {
  var definitions = new Map();
  var list = (schema && schema.definitions) || [];
  for (var i = 0; i < list.length; i += 1) definitions.set(list[i].name, list[i]);

  var compiled = Object.create(null);
  compiled.ByteBuffer = ByteBuffer;
  list.forEach(function (definition) {
    if (definition.kind !== "ENUM") return;
    var table = Object.create(null);
    (definition.fields || []).forEach(function (field) {
      table[field.name] = field.value;
      table[field.value] = field.name;
    });
    compiled[definition.name] = table;
  });

  list.forEach(function (definition) {
    if (definition.kind !== "STRUCT" && definition.kind !== "MESSAGE") return;
    var fields = definition.fields || [];
    var readers = fields.map(function (field) { return readerFor(field, definitions, compiled); });
    var writers = fields.map(function (field) { return writerFor(field, definitions, compiled); });
    var fieldsByValue = new Map();
    fields.forEach(function (field, at) {
      if (!fieldsByValue.has(field.value)) fieldsByValue.set(field.value, at);
    });
    compiled["decode" + definition.name] = makeDecoder(definition, readers, fieldsByValue);
    compiled["encode" + definition.name] = makeEncoder(definition, writers);
  });
  return compiled;
}
