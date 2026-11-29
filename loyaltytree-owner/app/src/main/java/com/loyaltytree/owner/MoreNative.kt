package com.loyaltytree.owner

import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/** Native owner tools use the SAME authenticated business APIs as the website.
 * No WebView, no external website session, no owner token embedded in links.
 * Dangerous provider and gift-card payment operations are intentionally not faked.
 */
internal enum class MoreTool(val title: String) {
    Dashboard("Customer Dashboard"),
    Pulse("Customer Intelligence"),
    ProductIntelligence("Product Intelligence"),
    Team("Team & branches"),
    StaffIntelligence("Staff Intelligence"),
    Crm("Customer CRM"),
    Loyalty("Loyalty programs"),
    Satisfaction("Satisfaction"),
    Retention("Retention"),
    GiftCards("Gift cards"),
    Pos("POS integration"),
    Referrals("Referrals")
}

private val MoreInk = Color(0xFF123C32)
private val MoreMuted = Color(0xFF607569)
private val MoreLine = Color(0xFFE1E9DF)
private val MoreShape = RoundedCornerShape(15.dp)

@Composable
internal fun NativeMoreScreen(
    tool: MoreTool,
    session: OwnerSession,
    openCustomer: (String) -> Unit,
    openCard: () -> Unit,
    openCashiers: () -> Unit,
    openGreetings: () -> Unit,
    openCrm: () -> Unit,
    openCustomerEditor: (String) -> Unit
) {
    when (tool) {
        MoreTool.Dashboard -> CustomerFacingEditorScreen(openCustomerEditor)
        MoreTool.Pulse -> NativeScroll { CustomerPulseNativeScreen(session) }
        MoreTool.ProductIntelligence -> NativeScroll { CustomerPulseNativeScreen(session, productOnly = true) }
        MoreTool.Team -> TeamNativeScreen(session, openCashiers)
        MoreTool.StaffIntelligence -> StaffIntelligenceNative(session)
        MoreTool.Crm -> CrmNativeScreen(session, openCustomer)
        MoreTool.Loyalty -> LoyaltyNativeScreen(session, openCard)
        MoreTool.Satisfaction -> SatisfactionNativeScreen(session)
        MoreTool.Retention -> RetentionNativeScreen(session, openGreetings)
        MoreTool.GiftCards -> GiftCardsNativeScreen(session)
        MoreTool.Pos -> PosNativeScreen(session)
        MoreTool.Referrals -> ReferralsNativeScreen(session)
    }
}

private fun ownerPath(session: OwnerSession, path: String): String =
    "/api/v1/business/${java.net.URLEncoder.encode(session.slug, "UTF-8")}/$path"

internal suspend fun ownerRead(session: OwnerSession, path: String): Pair<Int, Any>? =
    withContext(Dispatchers.IO) { runCatching { API.get(ownerPath(session, path), session.token) }.getOrNull() }

private suspend fun ownerWrite(
    session: OwnerSession, method: String, path: String, body: JSONObject
): Pair<Int, Any>? = withContext(Dispatchers.IO) {
    runCatching {
        val url = ownerPath(session, path)
        when (method) {
            "POST" -> API.post(url, session.token, body)
            "PATCH" -> API.patch(url, session.token, body)
            "PUT" -> API.put(url, session.token, body)
            else -> throw IllegalArgumentException("Unsupported write")
        }
    }.getOrNull()
}

private fun apiError(result: Pair<Int, Any>?, fallback: String): String = when {
    result == null -> "Connection unavailable. Please try again."
    result.first in 200..299 -> ""
    result.first == 401 -> "Session expired. Sign in again."
    result.first == 403 -> API.message(result.second, "Your plan or account does not have access.")
    else -> API.message(result.second, fallback)
}

private fun JSONArray.toObjects(): List<JSONObject> = buildList {
    for (i in 0 until length()) optJSONObject(i)?.let { add(it) }
}

@Composable
private fun NativeLoad(
    session: OwnerSession, path: String, inset: Boolean = true,
    body: @Composable (Any, () -> Unit) -> Unit
) {
    var stamp by remember(session.slug, path) { mutableIntStateOf(0) }
    var payload by remember(session.slug, path) { mutableStateOf<Any?>(null) }
    var error by remember(session.slug, path) { mutableStateOf("") }
    var busy by remember(session.slug, path) { mutableStateOf(true) }
    LaunchedEffect(session.slug, session.token, path, stamp) {
        busy = true
        error = ""
        val res = ownerRead(session, path)
        if (res == null || res.first !in 200..299) {
            error = apiError(res, "Could not load ${path.substringBefore('?')}.")
            payload = null
        } else {
            payload = res.second
        }
        busy = false
    }
    Column(Modifier.fillMaxWidth().padding(if (inset) 16.dp else 0.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (busy) Text("Loading…", color = MoreMuted)
        if (error.isNotBlank()) {
            Text(error, color = Color(0xFF9F2D2D), fontSize = 13.sp)
            MoreAction("Try again") { stamp++ }
        }
        payload?.let { body(it) { stamp++ } }
    }
}

@Composable
private fun NativeScroll(content: @Composable () -> Unit) {
    Column(
        Modifier.fillMaxSize().background(Color(0xFFF4F7F1)).verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) { content() }
}

@Composable
private fun MorePanel(content: @Composable () -> Unit) {
    Column(
        Modifier.fillMaxWidth().border(1.dp, MoreLine, MoreShape).background(Color.White, MoreShape).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) { content() }
}

@Composable
private fun MoreHeader(title: String, caption: String) {
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(title, fontWeight = FontWeight.Bold, color = MoreInk, fontSize = 22.sp)
        Text(caption, color = MoreMuted, fontSize = 13.sp)
    }
}

@Composable
private fun MoreRow(label: String, value: String) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(label, color = MoreMuted, fontSize = 12.sp)
        Text(value.ifBlank { "—" }, color = MoreInk, fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
    }
}

@Composable
private fun MoreAction(title: String, enabled: Boolean = true, action: () -> Unit) {
    Button(
        onClick = action, enabled = enabled,
        colors = ButtonDefaults.buttonColors(containerColor = MoreInk),
        shape = RoundedCornerShape(12.dp)
    ) { Text(title) }
}

@Composable
private fun MoreInput(label: String, value: String, changed: (String) -> Unit) {
    OutlinedTextField(value = value, onValueChange = changed, label = { Text(label) },
        modifier = Modifier.fillMaxWidth(), singleLine = true)
}

@Composable
private fun TeamNativeScreen(session: OwnerSession, openCashiers: () -> Unit) {
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf("") }
    var address by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf("") }
    var adding by remember { mutableStateOf(false) }
    NativeScroll {
        NativeLoad(session, "branches") { raw, reload ->
            val branches = (raw as? JSONArray)?.toObjects().orEmpty()
            StitchHeading("Operations & team", "Team & Branch Management", "Manage outlets, staff and access permissions")
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                StitchStat("Branches", branches.size.toString(), "All outlets", Modifier.weight(1f))
                StitchStat("Active", branches.count { it.optBoolean("is_active", true) }.toString(), "Operating locations", Modifier.weight(1f))
            }
            MoreAction(if (adding) "Close new branch" else "+ Add branch") { adding = !adding }
            if (adding) MorePanel {
                StitchSectionTitle("New Branch", "Set up a new business location")
                MoreInput("New branch name", name) { name = it }
                MoreInput("Address (optional)", address) { address = it }
                MoreAction(if (busy) "Saving…" else "Add branch", !busy && name.trim().isNotBlank()) {
                    scope.launch {
                        busy = true
                        val res = ownerWrite(session, "POST", "branches", JSONObject().put("name", name.trim()).put("address", address.trim()))
                        busy = false
                        val failure = apiError(res, "Could not add branch.")
                        message = if (failure.isEmpty()) "Branch added." else failure
                        if (failure.isEmpty()) { name = ""; address = ""; adding = false; reload() }
                    }
                }
                if (message.isNotBlank()) Text(message, color = MoreInk)
            }
            branches.forEach { row ->
                val id = row.optString("public_id")
                var edit by remember(id) { mutableStateOf(false) }
                var newName by remember(id) { mutableStateOf(row.optString("name")) }
                var newAddress by remember(id) { mutableStateOf(row.optString("address")) }
                var active by remember(id) { mutableStateOf(row.optBoolean("is_active", true)) }
                MorePanel {
                    Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                        Text(row.optString("name"), fontWeight = FontWeight.Bold, fontSize = 16.sp, color = MoreInk, modifier = Modifier.weight(1f))
                        Text(if (row.optBoolean("is_active", true)) "● Active" else "○ Inactive",
                            color = if (row.optBoolean("is_active", true)) Color(0xFF247E5E) else MoreMuted,
                            fontWeight = FontWeight.SemiBold, fontSize = 11.sp)
                    }
                    Text(row.optString("address").ifBlank { "No branch address provided" }, color = MoreMuted, fontSize = 12.sp)
                    if (edit) {
                        MoreInput("Branch name", newName) { newName = it }
                        MoreInput("Address", newAddress) { newAddress = it }
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Text("Active", color = MoreInk)
                            androidx.compose.material3.Switch(active, { active = it })
                        }
                        MoreAction("Save branch", !busy && newName.trim().isNotBlank()) {
                            scope.launch {
                                busy = true
                                val body = JSONObject().put("name", newName.trim()).put("address", newAddress.trim()).put("is_active", active)
                                val res = ownerWrite(session, "PATCH", "branches/${java.net.URLEncoder.encode(id, "UTF-8")}", body)
                                busy = false
                                val failure = apiError(res, "Could not update branch.")
                                message = if (failure.isEmpty()) "Branch updated." else failure
                                if (failure.isEmpty()) { edit = false; reload() }
                            }
                        }
                    } else {
                        MoreAction("Edit branch") { edit = true }
                    }
                }
            }
            MorePanel {
                StitchSectionTitle("Staff & permissions", "Manage native cashier assignments")
                MoreAction("Manage staff assignments") { openCashiers() }
                Text("New staff invitations require secure PIN onboarding; this app will not issue default-PIN invitations.", color = MoreMuted, fontSize = 12.sp)
            }
        }
    }
}

@Composable
private fun CustomerFacingEditorScreen(openEditor: (String) -> Unit) {
    NativeScroll {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            StitchHeading("Customer experience", "Customer Dashboard", "Manage what customers see when they join or scan")
            Column(Modifier.fillMaxWidth().background(StitchStyle.forest, RoundedCornerShape(18.dp)).padding(18.dp)) {
                Text("YOUR CUSTOMER EXPERIENCE", color = StitchStyle.mint, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                Text("Everything your customers see, in one place", color = Color.White, fontSize = 20.sp, fontWeight = FontWeight.Bold)
                Text("Select a section to update its customer-facing settings.", color = Color.White.copy(alpha=.85f), fontSize = 12.sp)
            }
            val entries = listOf(
                Triple("digital_menu", "Digital Menu", "Products, photos, prices, availability and QR menu"),
                Triple("campaigns", "Campaigns", "Offers and customer promotions"),
                Triple("notifications", "Notifications", "Birthday and win-back messages"),
                Triple("wifi", "Guest Wi-Fi", "Network details displayed to customers"),
                Triple("points", "LT Points", "Customer rewards and LoyaltyTree points"),
                Triple("socials", "Social Links", "Your customer-facing social media profiles")
            )
            entries.forEach { (key, title, subtitle) ->
                StitchSurface(Modifier.clickable { openEditor(key) }) {
                    Text(title + "   ›", color = StitchStyle.forest, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                    Text(subtitle, color = StitchStyle.muted, fontSize = 12.sp)
                }
            }
        }
    }
}

@Composable
private fun CrmNativeScreen(session: OwnerSession, openCustomer: (String) -> Unit) {
    NativeScroll {
        Spacer(Modifier.height(6.dp))
        NativeLoad(session, "crm", inset = false) { raw, _ ->
            if (raw is JSONObject) StitchCrm(raw, openCustomer)
            else Text("CRM data is unavailable.", color = MoreMuted)
        }
    }
}

@Composable
private fun LoyaltyNativeScreen(session: OwnerSession, openCard: () -> Unit) {
    NativeScroll {
        Spacer(Modifier.height(6.dp))
        NativeLoad(session, "programs", inset = false) { raw, _ ->
            if (raw is JSONObject) {
                StitchLoyalty(raw, openCard)
                if (session.isOwner) {
                    raw.optJSONArray("programs")?.toObjects().orEmpty().forEach { program ->
                        val id = program.optString("public_id")
                        if (id.isNotBlank()) {
                            androidx.compose.runtime.key(id) {
                                MenuEarningNative(session, id, program.optString("name", program.optString("card_name", "Loyalty program")))
                            }
                        }
                    }
                }
            } else Text("Loyalty program data is unavailable.", color = MoreMuted)
        }
    }
}

@Composable
private fun SatisfactionNativeScreen(session: OwnerSession) {
    NativeScroll {
        NativeLoad(session, "feedback") { raw, _ ->
            val data = raw as? JSONObject ?: JSONObject()
            val summary = data.optJSONObject("summary") ?: JSONObject()
            MoreHeader("Customer satisfaction", "Customer feedback submitted through LoyaltyTree.")
            MorePanel {
                MoreRow("Responses", summary.optString("response_count", "0"))
                MoreRow("Average rating", summary.optString("average_rating", "Not yet rated") + " / 5")
                MoreRow("Positive responses", summary.optString("positive_percent", "0") + "%")
                MoreRow("Service · Quality · Value", listOf("service_average", "quality_average", "value_average").joinToString(" · ") { summary.optString(it, "—") })
            }
            val feedback = data.optJSONArray("feedback")?.toObjects().orEmpty()
            if (feedback.isEmpty()) Text("No feedback yet.", color = MoreMuted)
            feedback.take(75).forEach { row ->
                MorePanel {
                    Text(row.optString("customer_name", "Customer"), fontWeight = FontWeight.Bold, color = MoreInk)
                    MoreRow("Rating", "${row.optInt("rating")} / 5")
                    val comment = row.optString("comment")
                    if (comment.isNotBlank()) Text(comment, color = MoreInk)
                    MoreRow("Submitted", row.optString("created_at"))
                }
            }
        }
    }
}

@Composable
private fun RetentionNativeScreen(session: OwnerSession, openGreetings: () -> Unit) {
    NativeScroll {
        Spacer(Modifier.height(6.dp))
        NativeLoad(session, "retention-analytics", inset = false) { raw, _ ->
            if (raw is JSONObject) StitchRetentionOverview(raw, openGreetings)
            else Text("Retention report is unavailable.", color = MoreMuted)
        }
        NativeLoad(session, "retention-opportunities", inset = false) { raw, _ ->
            if (raw is JSONObject) StitchRetentionOpportunities(raw)
            else Text("Retention opportunities are unavailable.", color = MoreMuted)
        }
    }
}

@Composable
private fun GiftCardsNativeScreen(session: OwnerSession) {
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf("") }
    var faceValue by remember { mutableStateOf("") }
    var quantity by remember { mutableStateOf("1") }
    var confirm by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf("") }
    NativeScroll {
        NativeLoad(session, "gift-cards/overview") { raw, reloadOverview ->
            val data = raw as? JSONObject ?: JSONObject()
            MoreHeader("Gift cards", "Digital gift card inventory. The website and app share the same records.")
            MorePanel {
                MoreRow("Plan", data.optString("plan"))
                MoreRow("Issued", data.optInt("total_issued").toString())
                MoreRow("Available", data.optInt("available_cards").toString())
                MoreRow("Outstanding value", "₱${data.optString("outstanding_value", "0")}")
                MoreRow("Redeemed value", "₱${data.optString("redeemed_value", "0")}")
            }
            if (data.optBoolean("feature_enabled")) {
                MorePanel {
                    Text("Issue digital amount cards", color = MoreInk, fontWeight = FontWeight.Bold)
                    Text("Creating cards creates new customer-facing gift liabilities. Review the totals before confirming.", color = MoreMuted, fontSize = 12.sp)
                    MoreInput("Gift card title", name) { name = it; confirm = false }
                    MoreInput("Value (₱)", faceValue) { faceValue = it; confirm = false }
                    MoreInput("Quantity (1–20)", quantity) { quantity = it; confirm = false }
                    val amount = faceValue.toDoubleOrNull()
                    val count = quantity.toIntOrNull()
                    val valid = name.isNotBlank() && amount != null && amount > 0 && amount.isFinite() && count != null && count in 1..20
                    if (confirm && valid) {
                        Text("Confirm issuance: $count digital cards, ₱$amount each (₱${amount!! * count!!} total face value).", color = MoreInk, fontWeight = FontWeight.Bold)
                    }
                    MoreAction(if (confirm) "Confirm and issue cards" else "Review issuance", valid && !busy) {
                        if (!confirm) confirm = true
                        else scope.launch {
                            busy = true
                            val payload = JSONObject().put("name", name.trim()).put("gift_type", "amount")
                                .put("face_value", amount!!).put("quantity", count!!).put("print_option", "digital")
                            val res = ownerWrite(session, "POST", "gift-card-batches", payload)
                            busy = false
                            val failure = apiError(res, "Could not issue gift cards.")
                            message = if (failure.isEmpty()) "Cards issued. Refresh the card list." else failure
                            confirm = false
                            if (failure.isEmpty()) { name = ""; faceValue = ""; quantity = "1"; reloadOverview() }
                        }
                    }
                    if (message.isNotBlank()) Text(message, color = MoreInk)
                }
            } else {
                Text("New issuance is not included in this plan; existing gift cards remain visible.", color = MoreMuted)
            }
        }
        NativeLoad(session, "gift-cards?limit=100") { raw, reloadCards ->
            val data = raw as? JSONObject ?: JSONObject()
            val cards = data.optJSONArray("cards")?.toObjects().orEmpty()
            MorePanel {
                MoreRow("Listed cards", cards.size.toString())
                MoreAction("Refresh card list") { reloadCards() }
            }
            cards.take(75).forEach { row ->
                MorePanel {
                    Text(row.optString("name", "Gift card"), color = MoreInk, fontWeight = FontWeight.Bold)
                    MoreRow("Status", row.optString("status").replace('_', ' '))
                    MoreRow("Balance", if (row.optString("gift_type") == "item") "${row.optString("remaining_quantity")} uses" else "₱${row.optString("remaining_amount", "0")}")
                    MoreRow("Expires", row.optString("expires_at", "—"))
                }
            }
        }
    }
}

@Composable
private fun PosNativeScreen(session: OwnerSession) {
    var provider by remember { mutableStateOf("storehub") }
    NativeScroll {
        Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            MoreHeader("POS integration", "Native provider status, branch links and recent activity. Protected by your plan.")
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                MoreAction("StoreHub") { provider = "storehub" }
                MoreAction("Loyverse") { provider = "loyverse" }
            }
        }
        NativeLoad(session, "pos?provider=$provider") { raw, _ ->
            val data = raw as? JSONObject ?: JSONObject()
            MorePanel {
                MoreRow("Provider", provider.replaceFirstChar { it.uppercase() })
                MoreRow("Plan", data.optString("plan", "—"))
                val integration = data.optJSONObject("integration") ?: JSONObject()
                MoreRow("Status", integration.optString("status", "Not connected"))
                val connection = data.optJSONObject(if (provider == "storehub") "storehub_connection" else "loyverse_connection")
                MoreRow("Credentials", if (connection?.optBoolean("credentials_saved") == true) "Stored securely on server" else "Not connected")
                MoreRow("Branch mappings", (data.optJSONArray("branch_mappings")?.length() ?: 0).toString())
                MoreRow("Recent transactions", (data.optJSONArray("recent_transactions")?.length() ?: 0).toString())
            }
            data.optJSONArray("branch_mappings")?.toObjects()?.forEach { row ->
                MorePanel {
                    MoreRow("Branch", row.optString("branch_name", row.optString("branch_public_id")))
                    MoreRow("POS location", row.optString("external_location_name", row.optString("external_location_id")))
                }
            }
            Text("Provider connection, test transactions and go-live require a separate verified workflow. No test sale or connection is performed by opening this screen.", color = MoreMuted, fontSize = 12.sp)
        }
    }
}

@Composable
private fun ReferralsNativeScreen(session: OwnerSession) {
    val context = LocalContext.current
    NativeScroll {
        NativeLoad(session, "referrals") { raw, _ ->
            val data = raw as? JSONObject ?: JSONObject()
            val link = data.optString("referral_link")
            MoreHeader("Referrals", "Share your business referral link and see earned months.")
            MorePanel {
                MoreRow("Referral code", data.optString("referral_code"))
                MoreRow("Signups", data.optInt("signups").toString())
                MoreRow("Paying referrals", data.optInt("paying").toString())
                MoreRow("Free months earned", data.optInt("months_earned").toString())
                Text(data.optString("reward"), color = MoreMuted, fontSize = 13.sp)
                if (link.startsWith("https://")) MoreAction("Share referral link") {
                    val intent = Intent(Intent.ACTION_SEND).apply { type = "text/plain"; putExtra(Intent.EXTRA_TEXT, link) }
                    context.startActivity(Intent.createChooser(intent, "Share LoyaltyTree referral"))
                }
            }
            data.optJSONArray("referrals")?.toObjects()?.forEach { row ->
                MorePanel {
                    Text(row.optString("name", "Business"), color = MoreInk, fontWeight = FontWeight.Bold)
                    MoreRow("Status", row.optString("status"))
                    MoreRow("Paid", if (row.optBoolean("paid")) "Yes" else "Not yet")
                }
            }
        }
    }
}

@Composable
internal fun StaffIntelligenceNative(session: OwnerSession) {
    if (!session.canReport) return
    NativeScroll { StaffIntelligenceContent(session) }
}

@Composable
internal fun StaffIntelligenceContent(session: OwnerSession) {
    if (!session.canReport) return
    var days by remember(session.slug) { mutableIntStateOf(7) }
    val branch = java.net.URLEncoder.encode(session.branchId, "UTF-8")
    Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        StitchHeading("Operations & team", "Staff Intelligence", "Recorded order activity · Philippine time")
        StaffShiftReportNative(session, days)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf(7, 30, 90).forEach { period ->
                Button(onClick = { days = period }, enabled = days != period) { Text("${period}d") }
            }
        }
        NativeLoad(session, "menu-orders/staff-intelligence?days=$days&branch=$branch", inset = false) { raw, refresh ->
            val data = raw as? JSONObject
            if (data == null) {
                Text("Staff activity is unavailable.", color = MoreMuted)
            } else {
                val metrics = data.optJSONObject("metrics") ?: JSONObject()
                val events = data.optJSONArray("events")?.toObjects().orEmpty()
                val accounts = metrics.optJSONArray("accounts")?.toObjects().orEmpty()
                MorePanel {
                    StitchSectionTitle("Recorded activity", "Latest retrieved records")
                    MoreRow("Actions", events.size.toString())
                    MoreRow("Active accounts", accounts.size.toString())
                    MoreRow("Completions", data.optJSONObject("recent_action_counts")?.optInt("completed")?.toString() ?: "0")
                    listOf("preparation" to "Average preparation", "completion" to "Average completion").forEach { (key, label) ->
                        val metric = metrics.optJSONObject(key)
                        val seconds = metric?.optDouble("average_seconds") ?: Double.NaN
                        MoreRow(label, if (seconds.isFinite()) String.format(java.util.Locale.US, "%.1f min · %d orders", seconds / 60, metric?.optInt("sample_size") ?: 0) else "Unavailable")
                    }
                    Text("Durations measure order workflows, not individual staff speed.", color = MoreMuted, fontSize = 12.sp)
                    if (data.optBoolean("truncated")) Text("Latest 200 actions only.", color = MoreMuted, fontSize = 12.sp)
                    MoreAction("Refresh", action = refresh)
                }
                MorePanel {
                    StitchSectionTitle("Activity by account", "Authenticated operators")
                    accounts.forEach { account ->
                        androidx.compose.runtime.key(account.optString("actor")) {
                            var expanded by remember { mutableStateOf(false) }
                            MoreRow(account.optString("name"), "${account.optInt("actions")} actions · ${account.optInt("completed")} completed")
                            MoreAction(if (expanded) "Hide breakdown" else "View breakdown") { expanded = !expanded }
                            if (expanded) {
                                if (account.has("distinct_orders")) MoreRow("Distinct orders", account.optInt("distinct_orders").toString())
                                val counts = account.optJSONObject("action_counts")
                                if (counts != null) listOf("preparing" to "Accepted / preparing", "ready" to "Marked ready", "completed" to "Completed", "paid" to "Payment recorded", "cancelled" to "Cancelled", "void" to "Voided items", "add" to "Added items").forEach { (key, label) ->
                                    MoreRow(label, counts.optInt(key).toString())
                                }
                                listOf("same_account_preparation" to "Start to ready", "same_account_completion" to "Start to complete").forEach { (key, label) ->
                                    val metric = account.optJSONObject(key)
                                    val seconds = metric?.optDouble("average_seconds") ?: Double.NaN
                                    MoreRow(label, if (seconds.isFinite()) String.format(java.util.Locale.US, "%.1f min · %d orders", seconds / 60, metric?.optInt("sample_size") ?: 0) else "Insufficient recorded data")
                                }
                                Text("Same-account timings only. Elapsed time is not a measure of individual productivity.", color = MoreMuted, fontSize = 12.sp)
                            }
                        }
                    }
                    if (accounts.isEmpty()) Text("No recorded staff activity.", color = MoreMuted)
                }
                MorePanel {
                    StitchSectionTitle("Activity timeline", "Latest recorded actions")
                    events.forEach { event ->
                        val action = when (event.optString("operation")) {
                            "preparing" -> "Accepted / preparing"
                            "ready" -> "Order ready"
                            "completed" -> "Order completed"
                            "paid" -> "Payment confirmed"
                            "cancelled" -> "Order cancelled"
                            "void" -> "Item voided"
                            "add" -> "Items added"
                            else -> event.optString("operation")
                        }
                        val time = runCatching {
                            java.time.OffsetDateTime.parse(event.optString("created_at"))
                                .atZoneSameInstant(java.time.ZoneId.of("Asia/Manila"))
                                .format(java.time.format.DateTimeFormatter.ofPattern("MMM d, h:mm a", java.util.Locale.US))
                        }.getOrDefault("Time unavailable")
                        Text(event.optString("staff_name") + " · " + event.optString("actor").substringBefore(':'), color = MoreInk, fontWeight = FontWeight.Bold)
                        Text("$action · Order #${event.optString("order_number")} · $time", color = MoreMuted, fontSize = 12.sp)
                    }
                    if (events.isEmpty()) Text("No recorded actions in this period.", color = MoreMuted)
                }
            }
        }
    }
}

@Composable
internal fun MenuRewardsNative(session: OwnerSession) {
    if (!session.isOwner) return
    var expanded by remember(session.slug) { mutableStateOf(false) }
    MorePanel {
        MoreHeader("Category-based rewards", "Choose which menu categories earn stamps or points.")
        MoreAction(if (expanded) "Close reward settings" else "Manage category rewards") { expanded = !expanded }
        if (expanded) NativeLoad(session, "programs", inset = false) { raw, refresh ->
            val programs = (raw as? JSONObject)?.optJSONArray("programs")?.toObjects().orEmpty()
                .filter { it.optString("card_type") in setOf("stamp", "points", "hybrid") }
            if (programs.isEmpty()) Text("No eligible loyalty programs returned.", color = MoreMuted)
            programs.forEach { program ->
                val id = program.optString("public_id")
                if (id.isNotBlank()) androidx.compose.runtime.key(id) {
                    MenuEarningNative(session, id, program.optString("name", program.optString("card_name", "Loyalty program")))
                }
            }
            MoreAction("Refresh programs", action = refresh)
        }
    }
}

@Composable
private fun MenuEarningNative(session: OwnerSession, programId: String, name: String) {
    if (!session.isOwner) return
    val encodedId = java.net.URLEncoder.encode(programId, "UTF-8")
    val path = "programs/$encodedId/menu-earning"
    val scope = rememberCoroutineScope()
    var expanded by remember(session.slug, programId) { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
        MorePanel {
            StitchSectionTitle("Menu reward eligibility", name)
            MoreAction(if (expanded) "Close settings" else "Configure eligible categories") { expanded = !expanded }
            if (expanded) NativeLoad(session, path, inset = false) { raw, refresh ->
                val data = raw as? JSONObject
                if (data == null || !data.has("category_ids")) {
                    Text("Earning settings are unavailable.", color = MoreMuted)
                } else {
                    val initial = data.optJSONArray("category_ids")
                    var all by remember(data) { mutableStateOf(data.isNull("category_ids")) }
                    var selected by remember(data) {
                        mutableStateOf((0 until (initial?.length() ?: 0)).mapNotNull { initial?.optString(it)?.takeIf(String::isNotBlank) }.toSet())
                    }
                    var saving by remember(data) { mutableStateOf(false) }
                    var message by remember(data) { mutableStateOf("") }
                    val categories = data.optJSONArray("categories")?.toObjects().orEmpty()
                    Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                        androidx.compose.material3.RadioButton(selected = all, onClick = { all = true }, enabled = !saving)
                        Text("All categories")
                    }
                    Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                        androidx.compose.material3.RadioButton(selected = !all, onClick = { all = false }, enabled = !saving)
                        Text("Selected categories only")
                    }
                    if (!all) {
                        categories.forEach { category ->
                            val id = category.optString("public_id")
                            if (id.isNotBlank()) Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                                androidx.compose.material3.Checkbox(checked = id in selected, enabled = !saving,
                                    onCheckedChange = { checked -> selected = if (checked) selected + id else selected - id })
                                Text(category.optString("name"))
                            }
                        }
                        if (selected.isEmpty()) Text("No menu purchases will earn automatic points or stamps.", color = MoreMuted, fontSize = 12.sp)
                    }
                    MoreAction(if (saving) "Saving…" else "Save earning settings", enabled = !saving) {
                        val validIds = categories.map { it.optString("public_id") }.toSet()
                        if (!all && !validIds.containsAll(selected)) {
                            message = "A selected category is no longer available. Switch to all categories or refresh."
                        } else {
                            val value: Any = if (all) JSONObject.NULL else JSONArray(selected.sorted())
                            val body = JSONObject().put("category_ids", value)
                            saving = true
                            message = ""
                            scope.launch {
                                val result = ownerWrite(session, "PUT", path, body)
                                message = apiError(result, "Could not save earning settings.")
                                if (message.isEmpty()) {
                                    val saved = result?.second as? JSONObject
                                    val ids = saved?.optJSONArray("category_ids")
                                    val confirmed = if (all) saved?.has("category_ids") == true && saved.isNull("category_ids")
                                        else ids != null && (0 until ids.length()).map { ids.optString(it) }.toSet() == selected
                                    message = if (confirmed) "Earning settings saved." else "Save could not be confirmed. Refresh settings."
                                }
                                saving = false
                            }
                        }
                    }
                    MoreAction("Refresh settings", enabled = !saving, action = refresh)
                    if (message.isNotBlank()) Text(message, color = MoreInk, fontSize = 13.sp)
                }
            }
        }
    }
}


private fun shiftTime(value: String): String = runCatching {
    java.time.OffsetDateTime.parse(value).atZoneSameInstant(java.time.ZoneId.of("Asia/Manila"))
        .format(java.time.format.DateTimeFormatter.ofPattern("MMM d, h:mm a", java.util.Locale.US))
}.getOrDefault("Unavailable")

@Composable
internal fun StaffShiftSelfNative(session: OwnerSession) {
    if (session.role !in listOf("manager", "cashier")) return
    val coroutine = rememberCoroutineScope()
    var saving by remember(session.token) { mutableStateOf(false) }
    var message by remember(session.token) { mutableStateOf("") }
    var confirmEnd by remember(session.token) { mutableStateOf(false) }
    NativeLoad(session, "staff-shifts/me", inset = false) { raw, refresh ->
        val report = raw as? JSONObject
        if (report != null) MorePanel {
            val shift = report.optJSONObject("active_shift")
            val assigned = report.optString("assigned_branch")
            StitchSectionTitle("My shift", if (shift == null) "Not clocked in" else "On duty")
            if (shift != null) {
                MoreRow("Clocked in", shiftTime(shift.optString("clock_in")))
                MoreRow("Branch", if (shift.optString("branch_public_id") == session.branchId) session.branchName else shift.optString("branch_public_id"))
                if (!confirmEnd) MoreAction("End shift", !saving) { confirmEnd = true }
                else {
                    Text("Confirm clock-out for this shift?", color = MoreInk)
                    MoreAction("Confirm clock-out", !saving) {
                        saving = true
                        coroutine.launch {
                            val res = ownerWrite(session, "POST", "staff-shifts/clock", JSONObject().put("action", "out").put("shift_id", shift.optString("id")))
                            val failure = apiError(res, "Clock-out could not be confirmed.")
                            message = if (failure.isBlank()) "Clock-out recorded." else failure
                            saving = false
                            confirmEnd = false
                            refresh()
                        }
                    }
                    MoreAction("Keep shift open", !saving) { confirmEnd = false }
                }
            } else {
                if (assigned.isBlank()) Text("Ask your owner to assign a branch before clocking in.", color = MoreMuted)
                MoreAction("Clock in", !saving && assigned.isNotBlank()) {
                    saving = true
                    coroutine.launch {
                        val res = ownerWrite(session, "POST", "staff-shifts/clock", JSONObject().put("action", "in"))
                        val failure = apiError(res, "Clock-in could not be confirmed.")
                        message = if (failure.isBlank()) "Clock-in recorded." else failure
                        saving = false
                        refresh()
                    }
                }
            }
            MoreAction("Refresh shift", !saving) { refresh() }
            if (message.isNotBlank()) Text(message, color = MoreInk)
            Text("Attendance does not block order operations. Signing out does not end your shift.", color = MoreMuted, fontSize = 12.sp)
        }
    }
}

@Composable
private fun StaffShiftReportNative(session: OwnerSession, days: Int) {
    val branch = java.net.URLEncoder.encode(session.branchId, "UTF-8")
    NativeLoad(session, "staff-shifts/report?days=$days&branch=$branch", inset = false) { raw, refresh ->
        val report = raw as? JSONObject
        if (report != null) MorePanel {
            val shifts = report.optJSONArray("shifts")?.toObjects().orEmpty()
            StitchSectionTitle("Staff shifts", "Recorded attendance · Philippine time")
            MoreRow("Active shifts shown", shifts.count { it.isNull("clock_out") }.toString())
            MoreRow("Completed shifts shown", shifts.count { !it.isNull("clock_out") }.toString())
            if (report.optBoolean("truncated")) Text("Showing up to 200 shifts; active shifts first.", color = MoreMuted)
            if (shifts.isEmpty()) Text("No recorded shifts.", color = MoreMuted)
            shifts.forEach { shift ->
                val seconds = shift.optLong("elapsed_seconds").coerceAtLeast(0L)
                Text(shift.optString("staff_name") + " · " + shift.optString("role"), color = MoreInk, fontWeight = FontWeight.Bold)
                MoreRow("Branch", if (shift.optString("branch_public_id") == session.branchId) session.branchName else shift.optString("branch_public_id"))
                MoreRow("Clock-in", shiftTime(shift.optString("clock_in")))
                MoreRow("Clock-out", if (shift.isNull("clock_out")) "On duty" else shiftTime(shift.optString("clock_out")))
                MoreRow("Elapsed shift", "${seconds / 3600}h ${seconds % 3600 / 60}m")
                MoreRow("Recorded activity", "${shift.optInt("orders_handled")} orders · ${shift.optInt("completed")} completed · ${shift.optInt("actions")} actions")
                if (shift.isNull("clock_out") && seconds >= 16 * 3600) Text("Long open shift — review attendance.", color = MoreMuted)
                if (session.isOwner) ShiftCorrectionNative(session, shift, refresh)
            }
            MoreAction("Refresh shifts", action = refresh)
            Text("Elapsed time includes breaks; not payroll hours. Only recorded order activity is counted.", color = MoreMuted, fontSize = 12.sp)
        }
    }
}


@Composable
private fun ShiftCorrectionNative(session: OwnerSession, shift: JSONObject, refresh: () -> Unit) {
    androidx.compose.runtime.key(shift.optString("id"), shift.optString("clock_in"), shift.optString("clock_out")) {
        var open by remember { mutableStateOf(false) }
        var history by remember { mutableStateOf(false) }
        var newIn by remember { mutableStateOf(shift.optString("clock_in")) }
        var newOut by remember { mutableStateOf(if (shift.isNull("clock_out")) "" else shift.optString("clock_out")) }
        var reason by remember { mutableStateOf("") }
        var busy by remember { mutableStateOf(false) }
        var confirm by remember { mutableStateOf(false) }
        var message by remember { mutableStateOf("") }
        val scope = rememberCoroutineScope()
        val id = shift.optString("id")
        MoreAction(if (open) "Close correction" else "Correct attendance", !busy) { open = !open; confirm = false }
        if (open) {
            Text("Enter timestamps with timezone, e.g. 2026-11-29T17:00:00+08:00.", color = MoreMuted, fontSize = 12.sp)
            MoreInput("Corrected clock-in", newIn) { if (!busy) { newIn = it; confirm = false } }
            MoreInput("Corrected clock-out", newOut) { if (!busy) { newOut = it; confirm = false } }
            MoreInput("Reason", reason) { if (!busy) { reason = it.take(500); confirm = false } }
            val valid = runCatching {
                val start = java.time.OffsetDateTime.parse(newIn)
                val end = java.time.OffsetDateTime.parse(newOut)
                !end.isBefore(start) && !end.isAfter(java.time.OffsetDateTime.now()) && reason.isNotBlank()
            }.getOrDefault(false)
            if (!confirm) MoreAction("Review correction", valid && !busy) { confirm = true }
            else {
                Text("Save these corrected times? Original values will remain in the audit history.", color = MoreInk)
                MoreAction("Confirm correction", valid && !busy) {
                    busy = true
                    scope.launch {
                        val payload = JSONObject().put("expected_in", shift.optString("clock_in"))
                            .put("expected_out", if (shift.isNull("clock_out")) JSONObject.NULL else shift.optString("clock_out"))
                            .put("new_in", newIn).put("new_out", newOut).put("reason", reason.trim())
                        val result = ownerWrite(session, "POST", "staff-shifts/$id/correction", payload)
                        val failure = apiError(result, "Correction could not be confirmed.")
                        busy = false
                        confirm = false
                        message = if (failure.isBlank()) "Correction recorded." else failure
                        if (failure.isBlank()) { open = false; refresh() }
                    }
                }
            }
        }
        if (message.isNotBlank()) Text(message, color = MoreInk)
        MoreAction(if (history) "Hide correction history" else "Correction history", !busy) { history = !history }
        if (history) NativeLoad(session, "staff-shifts/$id/corrections", inset = false) { raw, reload ->
            val report = raw as? JSONObject
            val rows = report?.optJSONArray("corrections")?.toObjects().orEmpty()
            if (rows.isEmpty()) Text("No recorded corrections.", color = MoreMuted)
            rows.forEach { row ->
                MoreRow("Corrected at", shiftTime(row.optString("recorded_at")))
                MoreRow("Reason", row.optString("reason"))
                MoreRow("Original", shiftTime(row.optString("before_clock_in")) + " – " + if (row.isNull("before_clock_out")) "Not recorded" else shiftTime(row.optString("before_clock_out")))
                MoreRow("Corrected", shiftTime(row.optString("after_clock_in")) + " – " + shiftTime(row.optString("after_clock_out")))
            }
            if (report?.optBoolean("truncated") == true) Text("Latest 200 corrections shown.", color = MoreMuted)
            MoreAction("Refresh history", action = reload)
        }
    }
}
