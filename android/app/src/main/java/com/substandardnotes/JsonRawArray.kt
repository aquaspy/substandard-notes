package com.substandardnotes

/**
 * Splits a JSON array text into the raw text of its top-level elements without
 * deserializing them. This lets the database store payloads byte-exact (no
 * parse + re-serialize round trip per note) while still reading the few fields
 * it needs for indexing.
 *
 * Handles nested arrays/objects and string escapes. Throws on malformed input.
 */
object JsonRawArray {

    fun splitArray(json: String): List<String> {
        val elements = mutableListOf<String>()
        var index = 0
        val length = json.length

        fun skipWhitespace(from: Int): Int {
            var i = from
            while (i < length && json[i].isWhitespace()) i++
            return i
        }

        index = skipWhitespace(index)
        if (index >= length || json[index] != '[') {
            throw IllegalArgumentException("Expected a JSON array")
        }
        index++
        index = skipWhitespace(index)
        if (index < length && json[index] == ']') {
            return elements
        }

        while (index < length) {
            val elementStart = index
            index = skipValue(json, index)
            elements.add(json.substring(elementStart, index))
            index = skipWhitespace(index)
            if (index >= length) {
                throw IllegalArgumentException("Unterminated JSON array")
            }
            when (json[index]) {
                ',' -> {
                    index++
                    index = skipWhitespace(index)
                }
                ']' -> return elements
                else -> throw IllegalArgumentException("Expected ',' or ']' at $index")
            }
        }
        throw IllegalArgumentException("Unterminated JSON array")
    }

    /** Returns the index just past the value starting at [start]. */
    private fun skipValue(json: String, start: Int): Int {
        var index = start
        val length = json.length
        when (json[index]) {
            '"' -> return skipString(json, index)
            '{', '[' -> {
                val open = json[index]
                val close = if (open == '{') '}' else ']'
                var depth = 0
                while (index < length) {
                    when (json[index]) {
                        '"' -> index = skipString(json, index)
                        open -> {
                            depth++
                            index++
                        }
                        close -> {
                            depth--
                            index++
                            if (depth == 0) return index
                        }
                        '{' , '[' -> {
                            // Nested container of the other type: track with a stack-free
                            // approach by recursing into skipValue for accuracy.
                            index = skipValue(json, index)
                        }
                        else -> index++
                    }
                }
                throw IllegalArgumentException("Unterminated container")
            }
            else -> {
                // Primitive: number, true, false, null.
                while (index < length && json[index] != ',' && json[index] != ']' && json[index] != '}' && !json[index].isWhitespace()) {
                    index++
                }
                return index
            }
        }
    }

    private fun skipString(json: String, start: Int): Int {
        var index = start + 1
        val length = json.length
        while (index < length) {
            when (json[index]) {
                '\\' -> index += 2
                '"' -> return index + 1
                else -> index++
            }
        }
        throw IllegalArgumentException("Unterminated string")
    }
}
