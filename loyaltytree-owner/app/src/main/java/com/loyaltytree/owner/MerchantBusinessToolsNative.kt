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
internal fun MerchantBusinessToolsNative(session:OwnerSession?,initialScreen:String="") {
    if(session==null||!session.isOwner){Text("Owner access required.");return}
    androidx.compose.runtime.key(session.slug,session.token){
        var available by remember{mutableStateOf(emptyMap<String,Boolean>())}
        var screen by remember(initialScreen){mutableStateOf(initialScreen)}
        var refresh by remember{mutableIntStateOf(0)}
        var loading by remember{mutableStateOf(true)}
        var error by remember{mutableStateOf("")}
        val chat=remember{SupportChatApi(false){session.token}}
        val recap=remember{WeeklyRecapApi{session.token}}
        val notifications=remember{PlatformNotificationApi{session.token}}
        LaunchedEffect(refresh){
            available=emptyMap();loading=true;error=""
            try{
                val result=withContext(Dispatchers.IO){API.get("/api/v1/business-tools/status",session.token)}
                check(result.first in 200..299)
                val flags=(result.second as JSONObject).getJSONObject("features")
                available=listOf("support_chat","weekly_recaps","help_center","notification_center").associateWith{flags.opt(it)==true}
                // Keep the requested destination visible, even if server access is off.
            }catch(c:CancellationException){throw c}
            catch(_:Exception){error="New business tools are not available for this account."}
            finally{loading=false}
        }
        BackHandler(screen.isNotBlank()){screen=""}
        Column(Modifier.fillMaxSize()){
            if(screen.isNotBlank())OutlinedButton(onClick={screen=""},modifier=Modifier.padding(8.dp)){Text("Back to business tools")}
            Box(Modifier.weight(1f).fillMaxWidth()){
                when {
                    screen=="help_center" && available[screen]!=true -> Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement=Arrangement.spacedBy(12.dp)){
                        Text("Help Center",style=MaterialTheme.typography.headlineSmall)
                        Text("Basic guides · available offline",style=MaterialTheme.typography.bodyMedium)
                        Text("Scan rewards: open Scan to earn or Scan to stamp, scan the wallet card, then confirm the action.")
                        Text("Menu: open Menu to edit items, manage daily stock and choose reward-eligible categories.")
                        Text("Point of Intelligence: open the Home shortcut to view business, customer, product and staff reports.")
                        Text("Live support and report notifications require server activation.",style=MaterialTheme.typography.bodySmall)
                        OutlinedButton(onClick={screen="support_chat"}){Text("Support Chat availability")}
                    }
                    else -> when(if(!loading&&available[screen]==true)screen else ""){
                    "support_chat"->SupportConversationNative(chat,false,available["support_chat"]==true)
                    "weekly_recaps"->WeeklyBusinessRecapNative(recap,enabled=available["weekly_recaps"]==true)
                    "notification_center"->PlatformNotificationCenter(notifications,enabled=available["notification_center"]==true,openTarget={type,_->
                        val destination=if(type=="weekly_recap")"weekly_recaps" else "support_chat"
                        if(available[destination]==true){screen=destination;true}else false
                    })
                    "help_center"->PlatformHelpCenter("merchant",available["help_center"]==true,available,onSupport={screen="support_chat"})
                    else->Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),verticalArrangement=Arrangement.spacedBy(12.dp)){
                        Text("Business Tools",style=MaterialTheme.typography.headlineSmall)
                        if (screen.isNotBlank() && !loading && available[screen] != true) Text("This service is not active for your account yet. No message or report has been sent.", style = MaterialTheme.typography.bodyMedium)
                        if(loading)LinearProgressIndicator(Modifier.fillMaxWidth())
                        if(error.isNotBlank())Text(error,color=MaterialTheme.colorScheme.error)
                        listOf("support_chat" to "Chat with LoyaltyTree Team","weekly_recaps" to "Weekly Business Recaps","help_center" to "Help Center & What's New","notification_center" to "Notification Center").forEach{(id,label)->
                            Card(Modifier.fillMaxWidth()){
                                Column(Modifier.padding(16.dp)){
                                    Text(label,style=MaterialTheme.typography.titleMedium)
                                    if(available[id]==true)Button(onClick={screen=id}){Text("Open")}
                                    else Text(if(loading)"Checking access…" else "Not enabled yet",style=MaterialTheme.typography.bodySmall)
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
}
