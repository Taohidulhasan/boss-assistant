package ie.bdtrading.boss

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.longOrNull

/** Forgiving readers for server JSON: a missing or odd field never crashes the app. */
fun JsonElement?.obj(key: String): JsonObject? = (this as? JsonObject)?.get(key) as? JsonObject
fun JsonElement?.arr(key: String): List<JsonElement> = ((this as? JsonObject)?.get(key) as? JsonArray) ?: emptyList()
fun JsonElement?.list(): List<JsonElement> = (this as? JsonArray) ?: emptyList()

fun JsonElement?.str(key: String, default: String = ""): String {
    val v = (this as? JsonObject)?.get(key) ?: return default
    if (v is JsonNull) return default
    return (v as? JsonPrimitive)?.content ?: default
}

fun JsonElement?.strOrNull(key: String): String? = str(key, "").ifEmpty { null }

fun JsonElement?.num(key: String, default: Double = 0.0): Double {
    val p = (this as? JsonObject)?.get(key) as? JsonPrimitive ?: return default
    return p.doubleOrNull ?: p.content.replace(",", "").toDoubleOrNull() ?: default
}

fun JsonElement?.long(key: String, default: Long = 0): Long {
    val p = (this as? JsonObject)?.get(key) as? JsonPrimitive ?: return default
    return p.longOrNull ?: p.doubleOrNull?.toLong() ?: default
}

fun JsonElement?.int(key: String, default: Int = 0): Int = long(key, default.toLong()).toInt()

fun JsonElement?.bool(key: String, default: Boolean = false): Boolean {
    val p = (this as? JsonObject)?.get(key) as? JsonPrimitive ?: return default
    return p.booleanOrNull ?: default
}

fun JsonElement?.has(key: String): Boolean {
    val v = (this as? JsonObject)?.get(key) ?: return false
    return v !is JsonNull
}
