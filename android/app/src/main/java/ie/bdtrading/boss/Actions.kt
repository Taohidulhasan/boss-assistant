package ie.bdtrading.boss

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.Toast
import androidx.core.content.FileProvider
import java.io.File
import java.net.URLEncoder

/** Things the phone does itself: dial, open WhatsApp, open a PDF. */
object Actions {
    fun cleanPhone(raw: String): String {
        val keepPlus = raw.trim().startsWith("+") || raw.trim().startsWith("00")
        val digits = raw.filter { it.isDigit() }.removePrefix(if (raw.trim().startsWith("00")) "00" else "")
        return if (keepPlus) "+$digits" else digits
    }

    /** WhatsApp wants an international number without "+": Irish 08x numbers become 3538x. */
    fun whatsappNumber(raw: String): String {
        val p = cleanPhone(raw).removePrefix("+")
        return if (p.startsWith("0")) "353" + p.drop(1) else p
    }

    fun dial(context: Context, phone: String) {
        if (phone.isBlank()) return toast(context, "No phone number saved for this customer.")
        val i = Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + cleanPhone(phone)))
        start(context, i, "No phone app found.")
    }

    fun whatsapp(context: Context, phone: String, text: String = "") {
        if (phone.isBlank()) return toast(context, "No WhatsApp number saved for this customer.")
        val url = "https://wa.me/" + whatsappNumber(phone) +
            if (text.isNotBlank()) "?text=" + URLEncoder.encode(text, "UTF-8") else ""
        start(context, Intent(Intent.ACTION_VIEW, Uri.parse(url)), "WhatsApp isn't installed.")
    }

    fun openPdf(context: Context, file: File) {
        val uri = FileProvider.getUriForFile(context, context.packageName + ".files", file)
        val i = Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/pdf")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        start(context, Intent.createChooser(i, file.name), "No PDF viewer found.")
    }

    fun sharePdf(context: Context, file: File, text: String = "") {
        val uri = FileProvider.getUriForFile(context, context.packageName + ".files", file)
        val i = Intent(Intent.ACTION_SEND).setType("application/pdf")
            .putExtra(Intent.EXTRA_STREAM, uri)
            .putExtra(Intent.EXTRA_TEXT, text)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        start(context, Intent.createChooser(i, "Forward ${file.name}"), "Nothing to share with.")
    }

    private fun start(context: Context, i: Intent, fail: String) {
        try {
            context.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (e: ActivityNotFoundException) {
            toast(context, fail)
        }
    }

    fun toast(context: Context, msg: String) = Toast.makeText(context, msg, Toast.LENGTH_LONG).show()
}
