package ie.bdtrading.boss.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import ie.bdtrading.boss.ApiException
import kotlinx.coroutines.CancellationException

class Loader<T> {
    var data by mutableStateOf<T?>(null)
    var error by mutableStateOf<String?>(null)
    var loading by mutableStateOf(true)
    internal var version by mutableIntStateOf(0)
    fun reload() { version++ }
}

/** Loads data for a screen, keeps the last good result while reloading, and turns failures into a message. */
@Composable
fun <T> rememberLoader(vararg keys: Any?, load: suspend () -> T): Loader<T> {
    val l = remember(*keys) { Loader<T>() }
    LaunchedEffect(l, l.version) {
        l.loading = true
        try {
            l.data = load()
            l.error = null
        } catch (e: CancellationException) {
            throw e
        } catch (e: ApiException) {
            l.error = e.message
        } catch (e: Exception) {
            l.error = "Something went wrong: ${e.message ?: e.javaClass.simpleName}"
        } finally {
            l.loading = false
        }
    }
    return l
}

/** Runs a one-off action (send, mark done...) and reports errors as text. */
suspend fun attempt(onError: (String) -> Unit, block: suspend () -> Unit): Boolean = try {
    block(); true
} catch (e: CancellationException) {
    throw e
} catch (e: ApiException) {
    onError(e.message ?: "Failed."); false
} catch (e: Exception) {
    onError("Something went wrong: ${e.message ?: e.javaClass.simpleName}"); false
}
