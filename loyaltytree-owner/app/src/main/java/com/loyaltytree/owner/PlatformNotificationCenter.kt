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

internal class PlatformNotificationApi(private val accessToken:suspend ()->String?) {
    private suspend fun token():String {
        val value=accessToken().orEmpty()
        check(value.isNotBlank()&&!value.startsWith("admin-token-"))
        return value
    }
    suspend fun inbox():List<JSONObject> {
        val access=token()
        return withContext(Dispatchers.IO) {
            val result=API.get("/api/v1/notifications",access)
            check(result.first in 200..299)
            val rows=result.second as JSONArray
            List(rows.length()){rows.getJSONObject(it)}
        }
    }
    suspend fun read(id:String) {
        val access=token()
        withContext(Dispatchers.IO) {
            val result=API.post("/api/v1/notifications/"+UUID.fromString(id)+"/read",access,JSONObject())
            check(result.first in 200..299)
        }
    }
}

@Composable
internal fun PlatformNotificationCenter(api:PlatformNotificationApi?,enabled:Boolean=false,
    openTarget:suspend (String,String)->Boolean) {
    if(!enabled||api==null){Text("Notification access is not enabled.");return}
    val scope=rememberCoroutineScope()
    var rows by remember(api){mutableStateOf(emptyList<JSONObject>())}
    var filter by remember(api){mutableStateOf("all")}
    var error by remember(api){mutableStateOf("")}
    var busy by remember(api){mutableStateOf(false)}
    LaunchedEffect(api){
        while(true){
            try{rows=api.inbox();error=""}
            catch(c:CancellationException){throw c}
            catch(_:Exception){rows=emptyList();error="Notifications unavailable."}
            delay(30000)
        }
    }
    val labels=mapOf("all" to "All","unread" to "Unread","support_message" to "Chat","support_assignment" to "Assignment","weekly_recap" to "Recap")
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),verticalArrangement=Arrangement.spacedBy(12.dp)){
        Text("Notification Center",style=MaterialTheme.typography.headlineSmall)
        Text(rows.count{!it.optBoolean("read")}.toString()+" unread in loaded notifications")
        if(error.isNotBlank())Text(error,color=MaterialTheme.colorScheme.error)
        var expanded by remember(api){mutableStateOf(false)}
        Box{
            OutlinedButton(onClick={expanded=true}){Text(labels[filter] ?: "All")}
            DropdownMenu(expanded=expanded,onDismissRequest={expanded=false}){
                labels.forEach{(key,title)->DropdownMenuItem(text={Text(title)},onClick={filter=key;expanded=false})}
            }
        }
        val visible=rows.filter{filter=="all"||(filter=="unread"&&!it.optBoolean("read"))||it.optString("type")==filter}
        if(visible.isEmpty())Text("No notifications to display.")
        visible.forEach{row->
            Card(Modifier.fillMaxWidth()){
                Column(Modifier.padding(14.dp),verticalArrangement=Arrangement.spacedBy(6.dp)){
                    Text(row.optString("title"),style=MaterialTheme.typography.titleMedium)
                    Text(row.optString("body"))
                    Text(if(row.optBoolean("read"))"Read" else "Unread",style=MaterialTheme.typography.labelSmall)
                    OutlinedButton(enabled=!busy&&row.optString("type") in setOf("support_message","support_assignment","weekly_recap"),onClick={
                        busy=true
                        scope.launch{
                            try{
                                val target=UUID.fromString(row.getString("target_id")).toString()
                                check(openTarget(row.getString("type"),target))
                                api.read(row.getString("id"));rows=api.inbox()
                            }catch(c:CancellationException){throw c}
                            catch(_:Exception){error="Could not open notification."}
                            finally{busy=false}
                        }
                    }){Text("Open")}
                }
            }
        }
    }
}
