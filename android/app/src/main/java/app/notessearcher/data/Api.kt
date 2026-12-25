package app.notessearcher.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.concurrent.TimeUnit

/** The server answered with an error (4xx/5xx). Network failures surface as plain IOExceptions. */
class ApiException(val status: Int, message: String) : Exception(message)

/** Thin client for the Notes Searcher web API. Every call is a suspend function run on the IO dispatcher. */
class Api(private val baseUrl: String, private val token: String?) {

    private val jsonType = "application/json".toMediaType()

    private fun url(path: String, query: Map<String, String> = emptyMap()) =
        "${baseUrl.trimEnd('/')}/api$path".toHttpUrl().newBuilder().apply {
            query.forEach { (k, v) -> addQueryParameter(k, v) }
        }.build()

    private suspend fun <T> call(
        method: String,
        path: String,
        body: String?,
        serializer: KSerializer<T>,
        query: Map<String, String> = emptyMap(),
    ): T = withContext(Dispatchers.IO) {
        val request = Request.Builder()
            .url(url(path, query))
            .method(method, body?.toRequestBody(jsonType))
            .apply { if (token != null) header("Authorization", "Bearer $token") }
            .build()
        client.newCall(request).execute().use { res ->
            val text = res.body.string()
            if (!res.isSuccessful) {
                val msg = runCatching { json.decodeFromString(ErrorBody.serializer(), text).error }.getOrNull()
                throw ApiException(res.code, msg ?: "Server error (${res.code})")
            }
            try {
                json.decodeFromString(serializer, text)
            } catch (e: Exception) {
                throw IOException("Unexpected response from server", e)
            }
        }
    }

    private fun credentials(username: String, password: String) = buildJsonObject {
        put("username", username)
        put("password", password)
        put("client", "app") // ask for a token instead of a cookie
    }.toString()

    suspend fun me() = call("GET", "/auth/me", null, MeResponse.serializer())

    suspend fun login(username: String, password: String) =
        call("POST", "/auth/login", credentials(username, password), AuthResponse.serializer())

    suspend fun register(username: String, password: String) =
        call("POST", "/auth/register", credentials(username, password), AuthResponse.serializer())

    /** Ends this session on the server, so a copied token stops working too. */
    suspend fun logout() {
        call("POST", "/auth/logout", "{}", JsonElement.serializer())
    }

    /** Changes since [since], or everything when null. */
    suspend fun sync(since: Long?) =
        call("GET", "/sync", null, SyncResponse.serializer(), if (since != null) mapOf("since" to "$since") else emptyMap())

    suspend fun createBook(input: BookInput) =
        call("POST", "/books", json.encodeToString(BookInput.serializer(), input), BookEnvelope.serializer()).book

    suspend fun updateBook(id: Long, input: BookInput) =
        call("PUT", "/books/$id", json.encodeToString(BookInput.serializer(), input), BookEnvelope.serializer()).book

    suspend fun deleteBook(id: Long) {
        call("DELETE", "/books/$id", "{}", JsonElement.serializer())
    }

    suspend fun import(payload: String) = call("POST", "/import", payload, ImportResult.serializer())

    @kotlinx.serialization.Serializable
    data class BookEnvelope(val book: Book)

    companion object {
        private val client = OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .build()
    }
}
