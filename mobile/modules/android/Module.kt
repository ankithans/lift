package exact.app

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.provider.Telephony
import dev.exact.canvas.ExactModule
import dev.exact.canvas.ExactReply
import org.json.JSONArray
import org.json.JSONObject

/**
 * Lift's Android data module: bank SMS alerts for Money (screens/money-alerts.contract, data/money-alerts.ts).
 * Only messages from a bank's sender ID (or naming a known bank) are read past their sender; the data module
 * then keeps only those that look like a transaction before anything is sent to Lift.
 */
class Module : ExactModule() {
    private val sms = Manifest.permission.READ_SMS

    override fun call(request: JSONObject): JSONObject = when (request.optString("op")) {
        "status" -> status()
        else -> throw UnsupportedOperationException("unknown op")
    }

    override fun later(request: JSONObject, reply: ExactReply) {
        when (request.optString("op")) {
            "status" -> reply.send(status())
            "ask" -> ask(reply)
            "settings" -> openSettings(reply)
            "scan" -> Thread { scan(request, reply) }.start()
            else -> reply.fail("unknown op")
        }
    }

    private fun granted() = context.agent ||
        context.application.checkSelfPermission(sms) == PackageManager.PERMISSION_GRANTED

    private fun status(): JSONObject {
        val prefs = context.application.getSharedPreferences("lift.sms", 0)
        val asked = prefs.getBoolean("asked", false)
        val rationale = context.activity?.shouldShowRequestPermissionRationale(sms) == true
        return JSONObject()
            .put("granted", granted())
            .put("blocked", !granted() && asked && !rationale)
    }

    private fun ask(reply: ExactReply) {
        if (granted()) return reply.send(status())
        val activity = context.activity ?: return reply.send(status())
        context.application.getSharedPreferences("lift.sms", 0).edit().putBoolean("asked", true).apply()
        activity.requestPermissions(arrayOf(sms), REQUEST)
        val main = Handler(Looper.getMainLooper())
        var lostFocus = false
        var waited = 0L
        fun check() {
            val front = context.activity
            if (front != null && !front.hasWindowFocus()) lostFocus = true
            val back = front != null && front.hasWindowFocus() && lostFocus
            if (granted() || back || waited > 60_000L) reply.send(status())
            else {
                waited += 250L
                main.postDelayed({ check() }, 250L)
            }
        }
        main.postDelayed({ check() }, 250L)
    }

    private fun openSettings(reply: ExactReply) {
        val activity = context.activity ?: return reply.send(status())
        val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", activity.packageName, null))
        activity.startActivity(intent)
        reply.send(status())
    }

    private fun scan(request: JSONObject, reply: ExactReply) {
        try {
            if (context.agent || !granted()) return reply.send(JSONObject().put("messages", JSONArray()).put("scannedTo", 0))
            val since = request.optLong("since", 0L)
            val max = request.optInt("max", 200).coerceIn(1, 500)
            val senders = HashSet<String>()
            request.optJSONArray("senders")?.let { list -> for (i in 0 until list.length()) senders.add(list.getString(i)) }
            val banks = Regex(request.optString("bodyBanks", "(?!)"), RegexOption.IGNORE_CASE)
            val out = JSONArray()
            var newest = since
            context.application.contentResolver.query(
                Telephony.Sms.Inbox.CONTENT_URI,
                arrayOf(Telephony.Sms.ADDRESS, Telephony.Sms.BODY, Telephony.Sms.DATE),
                "${Telephony.Sms.DATE} > ?",
                arrayOf(since.toString()),
                "${Telephony.Sms.DATE} ASC",
            )?.use { rows ->
                while (rows.moveToNext() && out.length() < max) {
                    val sender = rows.getString(0) ?: ""
                    val at = rows.getLong(2)
                    if (at > newest) newest = at
                    if (header(sender) !in senders) {
                        if (sender.any { it.isDigit() } && sender.count { it.isDigit() } >= 8) continue
                        if (!banks.containsMatchIn(rows.getString(1) ?: "")) continue
                    }
                    out.put(JSONObject().put("sender", sender).put("body", rows.getString(1) ?: "").put("receivedAt", at))
                }
            }
            reply.send(JSONObject().put("messages", out).put("scannedTo", newest))
        } catch (e: SecurityException) {
            reply.fail("Lift may not read SMS on this phone.")
        } catch (e: Exception) {
            reply.fail("Lift couldn’t read your messages.")
        }
    }

    private fun header(sender: String) = sender.trim().uppercase()
        .replace(Regex("^[A-Z]{2}-"), "")
        .replace(Regex("-[A-Z]$"), "")
        .replace(Regex("[^A-Z0-9]"), "")

    private companion object {
        const val REQUEST = 4207
    }
}
