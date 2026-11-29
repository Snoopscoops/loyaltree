package com.loyaltytree.owner

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject

internal interface FeatureAdminClient {
    suspend fun rules():List<JSONObject>
    suspend fun update(feature:String,audience:String,businessId:Int?,enabled:Boolean,reason:String)
}

@Composable
internal fun PlatformFeatureAdmin(client:FeatureAdminClient?,reauthenticate:suspend ()->Boolean,enabled:Boolean=false) {
    if(!enabled||client==null)return
    val scope=rememberCoroutineScope()
    var rules by remember(client){mutableStateOf(emptyList<JSONObject>())}
    var feature by remember(client){mutableStateOf("support_chat")}
    var audience by remember(client){mutableStateOf("merchant")}
    var business by remember(client){mutableStateOf("")}
    var on by remember(client){mutableStateOf(false)}
    var reason by remember(client){mutableStateOf("")}
    var confirmed by remember(client){mutableStateOf(false)}
    var busy by remember(client){mutableStateOf(false)}
    var error by remember(client){mutableStateOf("")}
    LaunchedEffect(client){
        try{rules=client.rules()}
        catch(c:CancellationException){throw c}
        catch(_:Exception){error="Feature controls unavailable."}
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),verticalArrangement=Arrangement.spacedBy(10.dp)){
        Text("Feature Controls",style=MaterialTheme.typography.headlineSmall)
        Text("Global off overrides business settings. Flags do not grant access.")
        if(error.isNotBlank())Text(error,color=MaterialTheme.colorScheme.error)
        listOf("support_chat","weekly_recaps","notification_center","team_management","help_center").forEach{key->
            Row{RadioButton(feature==key,{feature=key;confirmed=false;if(key=="team_management"){audience="team";business=""}},enabled=!busy);Text(key,Modifier.padding(top=12.dp))}
        }
        listOf("merchant","team").forEach{key->
            Row{RadioButton(audience==key,{audience=key;business="";confirmed=false},enabled=!busy&&(feature!="team_management"||key=="team"));Text(key,Modifier.padding(top=12.dp))}
        }
        if(audience=="merchant")OutlinedTextField(business,{business=it.take(10);confirmed=false},label={Text("Business ID (blank = global)")},enabled=!busy)
        Row{Checkbox(on,{on=it;confirmed=false},enabled=!busy);Text("Enable rule",Modifier.padding(top=12.dp))}
        OutlinedTextField(reason,{reason=it.take(500);confirmed=false},label={Text("Reason for change")},enabled=!busy,modifier=Modifier.fillMaxWidth())
        Row{Checkbox(confirmed,{confirmed=it},enabled=!busy);Text("Confirm this exact configuration change",Modifier.padding(top=12.dp))}
        Button(enabled=!busy&&confirmed&&reason.isNotBlank(),onClick={
            val id=business.trim().toIntOrNull()
            if(business.isNotBlank()&&(id==null||id<=0)){error="Invalid business ID.";return@Button}
            val f=feature;val a=audience;val active=on;val why=reason.trim()
            busy=true;error=""
            scope.launch{
                try{
                    check(reauthenticate())
                    client.update(f,a,id,active,why)
                    rules=client.rules();confirmed=false;reason=""
                }catch(c:CancellationException){throw c}
                catch(_:Exception){error="Change not confirmed. Verify access and refresh."}
                finally{busy=false}
            }
        }){Text("Save audited change")}
        Text("Configured rules",style=MaterialTheme.typography.titleLarge)
        rules.forEach{r->Text(r.optString("feature")+" · "+r.optString("audience")+" · "+if(r.optBoolean("enabled"))"Enabled" else "Disabled")}
    }
}
