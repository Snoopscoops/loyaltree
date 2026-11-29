package com.loyaltytree.owner

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

@Composable
internal fun MerchantBusinessToolsNative(session:OwnerSession?) {
    if(session==null||!session.isOwner){Text("Owner access required.");return}
    androidx.compose.runtime.key(session.slug,session.token){
        var available by remember{mutableStateOf(emptyMap<String,Boolean>())}
        var screen by remember{mutableStateOf("")}
        var refresh by remember{mutableIntStateOf(0)}
        var loading by remember{mutableStateOf(true)}
        var error by remember{mutableStateOf("")}
        val chat=remember{SupportChatApi(false){session.token}}
        val recap=remember{WeeklyRecapApi{session.token}}
        LaunchedEffect(refresh){
            available=emptyMap();screen="";loading=true;error=""
            try{
                val result=withContext(Dispatchers.IO){API.get("/api/v1/business-tools/status",session.token)}
                check(result.first in 200..299)
                val flags=(result.second as JSONObject).getJSONObject("features")
                available=listOf("support_chat","weekly_recaps","help_center").associateWith{flags.opt(it)==true}
            }catch(c:CancellationException){throw c}
            catch(_:Exception){error="New business tools are not available for this account."}
            finally{loading=false}
        }
        BackHandler(screen.isNotBlank()){screen=""}
        Column(Modifier.fillMaxSize()){
            if(screen.isNotBlank())OutlinedButton(onClick={screen=""},modifier=Modifier.padding(8.dp)){Text("Back to business tools")}
            Box(Modifier.weight(1f).fillMaxWidth()){
                when(screen){
                    "support_chat"->SupportConversationNative(chat,false,available["support_chat"]==true)
                    "weekly_recaps"->WeeklyBusinessRecapNative(recap,enabled=available["weekly_recaps"]==true)
                    "help_center"->PlatformHelpCenter("merchant",available["help_center"]==true,available,onSupport={screen="support_chat"})
                    else->Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),verticalArrangement=Arrangement.spacedBy(12.dp)){
                        Text("Business Tools",style=MaterialTheme.typography.headlineSmall)
                        if(loading)LinearProgressIndicator(Modifier.fillMaxWidth())
                        if(error.isNotBlank())Text(error,color=MaterialTheme.colorScheme.error)
                        listOf("support_chat" to "Chat with LoyaltyTree Team","weekly_recaps" to "Weekly Business Recaps","help_center" to "Help Center & What's New").forEach{(id,label)->
                            Card(Modifier.fillMaxWidth()){
                                Column(Modifier.padding(16.dp)){
                                    Text(label,style=MaterialTheme.typography.titleMedium)
                                    if(available[id]==true)Button(onClick={screen=id}){Text("Open")}
                                    else Text(if(loading)"Checking access…" else "Not enabled",style=MaterialTheme.typography.bodySmall)
                                }
                            }
                        }
                        OutlinedButton(enabled=!loading,onClick={refresh++}){Text("Refresh availability")}
                    }
                }
            }
        }
    }
}
