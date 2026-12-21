package ie.bdtrading.boss

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit

class ApiException(message: String, val status: Int = 0) : Exception(message)

/** Talks to the assistant server on the office PC. */
object Api {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }
    private val JSON_TYPE = "application/json; charset=utf-8".toMediaType()

    var client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(90, TimeUnit.SECONDS) // Sage + Claude can take a while
        .writeTimeout(30, TimeUnit.SECONDS)
        .build()

    /** For tests and the login screen: which server to call. */
    var baseUrlOverride: String? = null
    private val base: String get() = baseUrlOverride ?: Store.serverUrl
    /** For tests: use this login token instead of the saved one. */
    var tokenOverride: String? = null
    private val token: String get() = tokenOverride ?: runCatching { Store.token }.getOrDefault("")

    suspend fun get(path: String): JsonElement = call("GET", path, null)
    suspend fun post(path: String, body: JsonElement? = null): JsonElement = call("POST", path, body ?: JsonObject(emptyMap()))
    suspend fun patch(path: String, body: JsonElement): JsonElement = call("PATCH", path, body)
    suspend fun delete(path: String): JsonElement = call("DELETE", path, null)

    suspend fun login(server: String, password: String): String {
        val url = Store.normaliseUrl(server)
        if (url.isBlank()) throw ApiException("Enter the server address.")
        baseUrlOverride = url
        try {
            val res = call("POST", "/api/login", buildJsonObject { put("password", password) }, auth = false)
            val t = res.str("token")
            if (t.isBlank()) throw ApiException("This server is too old for the app. Update the assistant on the office PC.")
            return t
        } finally {
            baseUrlOverride = null
        }
    }

    private suspend fun call(method: String, path: String, body: JsonElement?, auth: Boolean = true): JsonElement =
        withContext(Dispatchers.IO) {
            if (base.isBlank()) throw ApiException("Server address is not set.")
            val rb = body?.let { json.encodeToString(JsonElement.serializer(), it).toRequestBody(JSON_TYPE) }
            val req = Request.Builder().url(base + path).method(method, rb).apply {
                header("Accept", "application/json")
                if (auth && token.isNotBlank()) header("Authorization", "Bearer $token")
            }.build()
            val res = executeWithRetry(req, idempotent = method == "GET")
            res.use { r ->
                val text = r.body?.string().orEmpty()
                val parsed = runCatching { json.parseToJsonElement(text) }.getOrNull()
                if (!r.isSuccessful) {
                    val msg = parsed.str("error").ifBlank {
                        when (r.code) {
                            401 -> "Please log in again."
                            404 -> "Not found on the server. The assistant on the office PC may need updating."
                            else -> "Server error (${r.code})."
                        }
                    }
                    throw ApiException(msg, r.code)
                }
                parsed ?: JsonPrimitive(text)
            }
        }

    /**
     * Phones drop connections when the screen turns off and Tailscale takes a moment to wake up,
     * so a failed connection is retried a few times before telling the boss anything.
     * GETs retry on any network error; other calls only when the request never reached the server.
     */
    private suspend fun executeWithRetry(req: Request, idempotent: Boolean): okhttp3.Response {
        val waits = longArrayOf(0, 800, 2000, 4000)
        var last: IOException? = null
        for (w in waits) {
            if (w > 0) kotlinx.coroutines.delay(w)
            try {
                return client.newCall(req).execute()
            } catch (e: IOException) {
                last = e
                client.connectionPool.evictAll() // old sockets die when the network or VPN changes
                val notSent = e is java.net.ConnectException || e is java.net.UnknownHostException || e is java.net.NoRouteToHostException ||
                    (e is java.net.SocketTimeoutException && e.message?.contains("connect", ignoreCase = true) == true)
                if (!idempotent && !notSent) break
            }
        }
        throw ApiException("Can't reach the assistant at $base. Check that Tailscale is switched on (or you're on the office Wi-Fi) and the phone has internet.")
            .also { it.initCause(last) }
    }

    /** Downloads a file (invoice/statement PDF) into the app cache so it can be opened or shared. */
    suspend fun download(fileId: Long, name: String, dir: File): File = withContext(Dispatchers.IO) {
        val req = Request.Builder().url("$base/api/files/$fileId")
            .header("Authorization", "Bearer $token").build()
        val res = try { executeWithRetry(req, idempotent = true) } catch (e: ApiException) {
            throw ApiException("Can't reach the assistant to download the file.")
        }
        res.use { r ->
            if (!r.isSuccessful) throw ApiException("The file isn't available any more (${r.code}).")
            dir.mkdirs()
            val safe = name.replace(Regex("[^\\w.\\- ]+"), "_").ifBlank { "document.pdf" }
            val f = File(dir, if (safe.endsWith(".pdf", true)) safe else "$safe.pdf")
            f.outputStream().use { out -> r.body!!.byteStream().copyTo(out) }
            f
        }
    }
}
