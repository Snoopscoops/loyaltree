package com.loyaltytree.owner

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

// Caller supplies only the verified session for the selected audience.
internal class SupportChatApi(private val team: Boolean, private val accessToken: suspend () -> String?) {
    private val root = "/api/v1/support/" + if (team) "team/tickets" else "merchant/tickets"
    private suspend fun call(method: String, path: String, body: JSONObject? = null): Any {
        val token = accessToken().orEmpty()
        check(token.isNotBlank() && !token.startsWith("admin-token-"))
        return withContext(Dispatchers.IO) {
            val result = when(method) {
                "GET" -> API.get(root+path, token)
                "POST" -> API.post(root+path, token, body ?: JSONObject())
                else -> error("Unsupported action")
            }
            check(result.first in 200..299) { "Support request rejected" }
            result.second
        }
    }
    private fun rows(value: Any): List<JSONObject> {
        val array = value as? JSONArray ?: error("Invalid response")
        return List(array.length()) { array.getJSONObject(it) }
    }
    private fun ticket(id: String) = "/" + UUID.fromString(id).toString()
    suspend fun tickets() = rows(call("GET",""))
    suspend fun history(id: String): List<JSONObject> {
        val result = mutableListOf<JSONObject>()
        var after = 0L
        repeat(20) {
            val page = rows(call("GET",ticket(id)+"/messages?after="+after))
            result.addAll(page)
            if(page.size<100) return result
            val last = page.last().getLong("id")
            check(last>after)
            after=last
        }
        return result
    }
    suspend fun read(id:String, messageId:Long) { call("POST",ticket(id)+"/read",JSONObject().put("message_id",messageId)) }
    suspend fun create(category:String, subject:String, body:String, requestId:String):String =
        (call("POST","",JSONObject().put("category",category).put("subject",subject).put("body",body).put("request_id",requestId)) as JSONObject).getString("id")
    suspend fun send(id:String,body:String,note:Boolean,requestId:String) {
        val payload=JSONObject().put("body",body).put("request_id",requestId)
        if(team) payload.put("internal_note",note)
        call("POST",ticket(id)+"/messages",payload)
    }
    suspend fun resolve(id:String,reopen:Boolean) { call("POST",ticket(id)+if(reopen) "/reopen" else "/resolve") }
    suspend fun assign(id:String,memberId:String) { call("POST",ticket(id)+"/assign",JSONObject().put("member_id",UUID.fromString(memberId).toString())) }
}

@Composable
internal fun SupportConversationNative(api: SupportChatApi?, team: Boolean, enabled: Boolean = false,
    assignable: List<PlatformTeamMember> = emptyList()) {
    if (!enabled || api == null) { Text("Support access is not enabled."); return }
    val scope=rememberCoroutineScope()
    var tickets by remember(api) { mutableStateOf(emptyList<JSONObject>()) }
    var messages by remember(api) { mutableStateOf(emptyList<JSONObject>()) }
    var selected by remember(api) { mutableStateOf<String?>(null) }
    var subject by remember(api) { mutableStateOf("") }
    var body by remember(api) { mutableStateOf("") }
    var category by remember(api) { mutableStateOf("technical") }
    var note by remember(api) { mutableStateOf(false) }
    var error by remember(api) { mutableStateOf("") }
    var busy by remember(api) { mutableStateOf(false) }
    var pendingKey by remember(api) { mutableStateOf("") }
    var pendingId by remember(api) { mutableStateOf("") }
    var target by remember(api) { mutableStateOf("") }
    LaunchedEffect(api,selected) {
        val id=selected
        messages=emptyList()
        while(true) {
            try {
                val rows=api.tickets()
                tickets=rows
                if(id!=null) {
                    val history=api.history(id)
                    messages=history
                    history.lastOrNull()?.let { api.read(id,it.getLong("id")) }
                }
            } catch(cancel: CancellationException) { throw cancel }
            catch(_:Exception) { error="Could not refresh conversations." }
            delay(10000)
        }
    }
    fun open(id:String?) {
        selected=id; body=""; note=false; pendingKey=""; pendingId=""; target=""; error=""
    }
    fun send() {
        if(busy || body.isBlank() || (selected==null && (team || subject.isBlank()))) return
        val id=selected; val message=body.trim(); val title=subject.trim(); val topic=category; val internal=note
        val key=JSONObject().put("id",id ?: "").put("body",message).put("subject",title).put("category",topic).put("note",internal).toString()
        if(key!=pendingKey) { pendingKey=key; pendingId=UUID.randomUUID().toString() }
        val rid=pendingId
        busy=true; error=""
        scope.launch {
            try {
                if(id==null) selected=api.create(topic,title,message,rid)
                else { api.send(id,message,internal,rid); messages=api.history(id) }
                body=""; subject=""; note=false; pendingKey=""; pendingId=""
            } catch(cancel:CancellationException) { throw cancel }
            catch(_:Exception) { error="Message not confirmed. Retry unchanged to avoid duplicates." }
            finally { busy=false }
        }
    }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val wide=maxWidth>=720.dp
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),verticalArrangement=Arrangement.spacedBy(12.dp)) {
            Text(if(team) "Support Inbox" else "Chat with LoyaltyTree Team",style=MaterialTheme.typography.headlineSmall)
            if(error.isNotBlank()) Text(error,color=MaterialTheme.colorScheme.error)
            if(busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            val inbox:@Composable ()->Unit = {
                Column(verticalArrangement=Arrangement.spacedBy(8.dp)) {
                    if(!team) OutlinedButton(enabled=!busy,onClick={open(null)}) { Text("New chat") }
                    tickets.forEach { row ->
                        OutlinedButton(modifier=Modifier.fillMaxWidth(),enabled=!busy,onClick={open(row.getString("id"))}) {
                            Column(Modifier.fillMaxWidth()) {
                                Text(row.optString("subject"))
                                Text(row.optString("status")+" · "+row.optInt("unread")+" unread",style=MaterialTheme.typography.bodySmall)
                            }
                        }
                    }
                }
            }
            val conversation:@Composable ()->Unit = {
                Column(verticalArrangement=Arrangement.spacedBy(10.dp)) {
                    val id=selected
                    val current=tickets.firstOrNull { it.optString("id")==id }
                    Text(current?.optString("subject") ?: if(team) "Select a conversation" else "New conversation",style=MaterialTheme.typography.titleLarge)
                    messages.forEach { row ->
                        Card(Modifier.fillMaxWidth()) {
                            Column(Modifier.padding(12.dp)) {
                                Text(row.optString("sender_name") + if(row.optBoolean("internal_note")) " · Internal note" else "")
                                Text(row.optString("body"))
                                Text(row.optString("created_at"),style=MaterialTheme.typography.bodySmall)
                            }
                        }
                    }
                    if(team && id!=null) {
                        OutlinedButton(enabled=!busy,onClick={
                            busy=true
                            scope.launch {
                                try { api.resolve(id,current?.optString("status")=="resolved"); tickets=api.tickets() }
                                catch(cancel:CancellationException){throw cancel}
                                catch(_:Exception){error="Status change failed."}
                                finally{busy=false}
                            }
                        }) { Text(if(current?.optString("status")=="resolved") "Reopen" else "Resolve") }
                        assignable.filter { it.active }.forEach { agent ->
                            Row { RadioButton(target==agent.id,{target=agent.id},enabled=!busy); Text(agent.displayName,Modifier.padding(top=12.dp)) }
                        }
                        if(assignable.isNotEmpty()) OutlinedButton(enabled=!busy&&target.isNotBlank(),onClick={
                            busy=true
                            scope.launch {
                                try{api.assign(id,target);tickets=api.tickets()}
                                catch(cancel:CancellationException){throw cancel}
                                catch(_:Exception){error="Assignment failed."}
                                finally{busy=false}
                            }
                        }){Text("Assign")}
                    }
                    if((id!=null||!team)&&current?.optString("status")!="resolved") {
                        if(id==null) {
                            listOf("technical","loyalty","orders","billing","feature","other").forEach { c ->
                                Row { RadioButton(category==c,{category=c},enabled=!busy);Text(c,Modifier.padding(top=12.dp)) }
                            }
                            OutlinedTextField(subject,{subject=it.take(200)},label={Text("Subject")},enabled=!busy,modifier=Modifier.fillMaxWidth())
                        }
                        if(team) Row { Checkbox(note,{note=it},enabled=!busy);Text("Internal note",Modifier.padding(top=12.dp)) }
                        OutlinedTextField(body,{body=it.take(6000)},label={Text("Message")},enabled=!busy,modifier=Modifier.fillMaxWidth())
                        Button(enabled=!busy&&body.isNotBlank(),onClick={send()}) { Text("Send message") }
                    }
                }
            }
            if(wide) Row(horizontalArrangement=Arrangement.spacedBy(24.dp)) {
                Box(Modifier.weight(1f)){inbox()};Box(Modifier.weight(2f)){conversation()}
            } else { inbox(); conversation() }
        }
    }
}
