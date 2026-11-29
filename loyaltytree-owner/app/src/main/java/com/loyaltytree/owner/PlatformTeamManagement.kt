package com.loyaltytree.owner

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

internal data class PlatformTeamMember(
    val id: String, val displayName: String, val email: String,
    val roles: Set<String>, val active: Boolean
)

internal interface PlatformTeamClient {
    suspend fun members(): List<PlatformTeamMember>
    suspend fun invite(email: String, displayName: String, roles: Set<String>)
    suspend fun changeMember(id: String, roles: Set<String>, active: Boolean)
}

// Only the dedicated platform admin session may provide this client.
// Never pass a merchant OwnerSession or the legacy shared admin credential.
private val platformRoles = linkedMapOf(
    "super_admin" to "Super Admin",
    "operations_admin" to "Operations",
    "finance_admin" to "Finance",
    "technical_admin" to "Technical",
    "support_lead" to "Support Lead",
    "support_agent" to "Support Agent",
    "sales_accounts" to "Sales & Accounts",
    "analyst" to "Analyst"
)

@Composable
private fun PlatformRolePicker(roles: Set<String>, enabled: Boolean, change: (Set<String>) -> Unit) {
    Text("Assigned roles", style = MaterialTheme.typography.titleSmall)
    platformRoles.forEach { (id, title) ->
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Checkbox(checked = id in roles, enabled = enabled,
                onCheckedChange = { change(if (it) roles + id else roles - id) })
            Text(title, modifier = Modifier.padding(top = 12.dp))
        }
    }
}

@Composable
internal fun PlatformTeamManagementScreen(
    client: PlatformTeamClient?,
    selfId: String?,
    reauthenticate: suspend () -> Boolean,
    enabled: Boolean = false
) {
    if (!enabled || client == null || selfId.isNullOrBlank()) {
        Column(Modifier.padding(20.dp)) {
            Text("Team Management", style = MaterialTheme.typography.headlineSmall)
            Text("Dedicated team authentication is unavailable.")
        }
        return
    }
    val scope = rememberCoroutineScope()
    var members by remember(client, selfId) { mutableStateOf(emptyList<PlatformTeamMember>()) }
    var search by remember(client, selfId) { mutableStateOf("") }
    var name by remember(client, selfId) { mutableStateOf("") }
    var email by remember(client, selfId) { mutableStateOf("") }
    var roles by remember(client, selfId) { mutableStateOf(setOf("support_agent")) }
    var edit by remember(client, selfId) { mutableStateOf<PlatformTeamMember?>(null) }
    var busy by remember(client, selfId) { mutableStateOf(false) }
    var error by remember(client, selfId) { mutableStateOf("") }
    var notice by remember(client, selfId) { mutableStateOf("") }
    suspend fun load() {
        members = client.members()
    }
    fun refresh() {
        if (busy) return
        busy = true; error = ""
        scope.launch {
            try { load() } catch (cancel: kotlinx.coroutines.CancellationException) { throw cancel }
            catch (_: Exception) { members = emptyList(); error = "Team directory unavailable. Check your session." }
            finally { busy = false }
        }
    }
    fun mutate(message: String, action: suspend () -> Unit) {
        if (busy) return
        busy = true; error = ""; notice = ""
        scope.launch {
            try {
                if (!reauthenticate()) { error = "Fresh authentication is required."; return@launch }
                action()
                notice = message
                load()
            } catch (cancel: kotlinx.coroutines.CancellationException) { throw cancel }
            catch (_: Exception) { error = "Could not complete the operation. Check your access or refresh." }
            finally { busy = false }
        }
    }
    LaunchedEffect(client, selfId) { refresh() }
    val filtered = members.filter { m -> (m.displayName + " " + m.email + " " + m.roles.joinToString()).contains(search, true) }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val wide = maxWidth >= 720.dp
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("Team Management", style = MaterialTheme.typography.headlineSmall)
            Text("Individual accounts · Specialized roles · Secure invitations")
            if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            if (error.isNotBlank()) Text(error, color = MaterialTheme.colorScheme.error)
            if (notice.isNotBlank()) Text(notice, color = MaterialTheme.colorScheme.primary)
            val directory: @Composable () -> Unit = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("Team directory", style = MaterialTheme.typography.titleLarge)
                    Text("${members.size} loaded · ${members.count { it.active }} active")
                    OutlinedTextField(search, { search = it }, label = { Text("Search team") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
                    OutlinedButton(onClick = { refresh() }, enabled = !busy) { Text("Refresh") }
                    if (filtered.isEmpty() && !busy) Text("No matching accounts.")
                    filtered.forEach { member ->
                        Card(Modifier.fillMaxWidth()) {
                            Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                Text(member.displayName, style = MaterialTheme.typography.titleMedium)
                                Text(member.email)
                                Text(member.roles.map { platformRoles[it] ?: it }.joinToString(" · "))
                                Text(if (member.active) "Active" else "Suspended")
                                if (member.id == selfId) Text("Your account")
                                else OutlinedButton(onClick = { edit = member }, enabled = !busy) { Text("Manage access") }
                            }
                        }
                    }
                }
            }
            val invitation: @Composable () -> Unit = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("Invite employee", style = MaterialTheme.typography.titleLarge)
                    OutlinedTextField(name, { name = it.take(100) }, label = { Text("Full name") }, enabled = !busy, modifier = Modifier.fillMaxWidth(), singleLine = true)
                    OutlinedTextField(email, { email = it.take(254) }, label = { Text("Work email") }, enabled = !busy, modifier = Modifier.fillMaxWidth(), singleLine = true)
                    PlatformRolePicker(roles, !busy) { roles = it }
                    Text("Invitation expires after 48 hours.")
                    Button(enabled = !busy && name.isNotBlank() && email.contains('@') && roles.isNotEmpty(), onClick = {
                        val recipient = email.trim(); val displayName = name.trim(); val selected = roles.toSet()
                        mutate("Invitation submitted.") {
                            client.invite(recipient, displayName, selected)
                            name = ""; email = ""; roles = setOf("support_agent")
                        }
                    }) { Text("Send invitation") }
                }
            }
            if (wide) Row(horizontalArrangement = Arrangement.spacedBy(24.dp)) {
                Box(Modifier.weight(1f)) { directory() }
                Box(Modifier.weight(1f)) { invitation() }
            } else { directory(); invitation() }
            edit?.let { member ->
                Card(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(16.dp)) {
                        Text("Manage ${member.displayName}", style = MaterialTheme.typography.titleLarge)
                        PlatformRolePicker(member.roles, !busy) { edit = member.copy(roles = it) }
                        Row {
                            Checkbox(member.active, { edit = member.copy(active = it) }, enabled = !busy)
                            Text("Account active", Modifier.padding(top = 12.dp))
                        }
                        Text("Changes are recorded in the audit trail.")
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(enabled = !busy && member.roles.isNotEmpty() && member.id != selfId, onClick = {
                                mutate("Account access updated.") { client.changeMember(member.id, member.roles, member.active); edit = null }
                            }) { Text("Confirm changes") }
                            OutlinedButton(enabled = !busy, onClick = { edit = null }) { Text("Cancel") }
                        }
                    }
                }
            }
        }
    }
}
