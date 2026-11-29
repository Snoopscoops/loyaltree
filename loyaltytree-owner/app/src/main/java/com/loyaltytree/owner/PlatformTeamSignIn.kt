package com.loyaltytree.owner

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.URL
import java.net.HttpURLConnection

private class TeamIdentityConfig(val origin:String,val key:String){
    override fun toString()="TeamIdentityConfig"
}
private suspend fun readTeamConfig():TeamIdentityConfig = withContext(Dispatchers.IO){
    val (code,body)=API.get("/api/v1/platform/team/sign-in-config","")
    check(code==200)
    val json=body as JSONObject
    val origin=json.getString("auth_origin")
    check(Regex("^https://[a-z0-9]+\\.supabase\\.co$").matches(origin))
    val key=json.getString("publishable_key")
    check(key.startsWith("sb_publishable_"))
    TeamIdentityConfig(origin,key)
}
private suspend fun teamLogin(config:TeamIdentityConfig,email:String,password:String):String = withContext(Dispatchers.IO){
    val connection=URL(config.origin+"/auth/v1/token?grant_type=password").openConnection() as HttpURLConnection
    try{
        connection.instanceFollowRedirects=false
        connection.requestMethod="POST"
        connection.connectTimeout=15000
        connection.readTimeout=15000
        connection.doOutput=true
        connection.setRequestProperty("apikey",config.key)
        connection.setRequestProperty("Content-Type","application/json")
        connection.outputStream.use{it.write(JSONObject().put("email",email).put("password",password).toString().toByteArray(Charsets.UTF_8))}
        check(connection.responseCode==200)
        val body=connection.inputStream.bufferedReader().use{it.readText()}
        JSONObject(body).getString("access_token").also{check(it.isNotBlank()&&!it.startsWith("admin-token-"))}
    }finally{connection.disconnect()}
}
private suspend fun teamLogout(config:TeamIdentityConfig,token:String)=withContext(Dispatchers.IO){
    val connection=URL(config.origin+"/auth/v1/logout?scope=local").openConnection() as HttpURLConnection
    try{
        connection.instanceFollowRedirects=false;connection.requestMethod="POST"
        connection.connectTimeout=10000;connection.readTimeout=10000
        connection.setRequestProperty("apikey",config.key);connection.setRequestProperty("Authorization","Bearer "+token)
        connection.responseCode
    }finally{connection.disconnect()}
}
private class NativeFeatureClient(private val access:String):FeatureAdminClient{
    override suspend fun rules():List<JSONObject> = withContext(Dispatchers.IO){
        val (code,body)=API.get("/api/v1/platform/features",access)
        check(code in 200..299)
        val rows=body as org.json.JSONArray
        List(rows.length()){rows.getJSONObject(it)}
    }
    override suspend fun update(feature:String,audience:String,businessId:Int?,enabled:Boolean,reason:String){
        withContext(Dispatchers.IO){
            val (code,_)=API.post("/api/v1/platform/features",access,JSONObject().put("feature",feature).put("audience",audience)
                .put("business_id",businessId?:JSONObject.NULL).put("enabled",enabled).put("reason",reason))
            check(code in 200..299)
        }
    }
}
@Composable
internal fun PlatformTeamSignIn(onClose:()->Unit){
    val scope=rememberCoroutineScope()
    var config by remember{mutableStateOf<TeamIdentityConfig?>(null)}
    var email by remember{mutableStateOf("")}
    var password by remember{mutableStateOf("")}
    var access by remember{mutableStateOf("")}
    var profile by remember{mutableStateOf<JSONObject?>(null)}
    var freshUntil by remember{mutableStateOf(0L)}
    var tab by remember{mutableStateOf("account")}
    var busy by remember{mutableStateOf(false)}
    var error by remember{mutableStateOf("")}
    LaunchedEffect(Unit){
        try{config=readTeamConfig()}
        catch(c:CancellationException){throw c}
        catch(_:Exception){error="Individual team login is not active on the server yet. Use your existing account until setup is complete."}
    }
    fun clear(){access="";profile=null;freshUntil=0;password="";tab="account"}
    fun close(){
        val token=access;val cfg=config
        clear()
        if(cfg!=null&&token.isNotBlank())scope.launch{try{teamLogout(cfg,token)}catch(c:CancellationException){throw c}catch(_:Exception){}finally{onClose()}}
        else onClose()
    }
    BackHandler{close()}
    LaunchedEffect(access){
        val token=access
        if(token.isBlank())return@LaunchedEffect
        while(true){
            delay(60000)
            try{profile=PlatformTeamApi{token}.currentMember().also{check(it.optBoolean("active"))}}
            catch(c:CancellationException){throw c}
            catch(_:Exception){clear();error="Session unavailable. Sign in again.";break}
        }
    }
    Column(Modifier.fillMaxSize()){
        Row(Modifier.fillMaxWidth().padding(12.dp),horizontalArrangement=Arrangement.SpaceBetween){
            OutlinedButton(onClick={close()}){Text("Back")}
            if(profile!=null)OutlinedButton(onClick={
                val token=access;val cfg=config;clear()
                if(cfg!=null)scope.launch{try{teamLogout(cfg,token)}catch(c:CancellationException){throw c}catch(_:Exception){}}
            }){Text("Sign out / reauthenticate")}
        }
        if(profile==null){
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp),verticalArrangement=Arrangement.spacedBy(12.dp)){
                Text("LoyaltyTree Team",style=MaterialTheme.typography.headlineMedium)
                Text("Sign in using your individual verified employee account.")
                if(error.isNotBlank())Text(error,color=MaterialTheme.colorScheme.error)
                OutlinedTextField(email,{email=it.take(254)},label={Text("Work email")},singleLine=true,enabled=!busy,modifier=Modifier.fillMaxWidth())
                OutlinedTextField(password,{password=it},label={Text("Password")},visualTransformation=PasswordVisualTransformation(),singleLine=true,enabled=!busy,modifier=Modifier.fillMaxWidth())
                Button(enabled=config!=null&&!busy&&email.contains('@')&&password.isNotBlank(),onClick={
                    val cfg=config?:return@Button
                    val user=email.trim();val secret=password;busy=true;error=""
                    scope.launch{
                        try{
                            val token=teamLogin(cfg,user,secret)
                            val member=PlatformTeamApi{token}.currentMember()
                            check(member.optBoolean("active")&&member.optString("id").isNotBlank())
                            access=token;profile=member;freshUntil=android.os.SystemClock.elapsedRealtime()+240000L
                        }catch(c:CancellationException){throw c}
                        catch(_:Exception){clear();error="Team sign-in failed. Check your verified account."}
                        finally{password="";busy=false}
                    }
                }){Text(if(busy)"Signing in…" else "Sign in")}
            }
        }else{
            val member=profile?:return@Column
            val roleArray=member.optJSONArray("roles")
            val roles=(0 until (roleArray?.length()?:0)).map{roleArray!!.optString(it)}.toSet()
            val superAdmin="super_admin" in roles
            val canSupport=roles.any{it in setOf("super_admin","operations_admin","finance_admin","technical_admin","support_lead","support_agent","sales_accounts")}
            val token=access
            val api=remember(token){PlatformTeamApi{token}}
            val support=remember(token){SupportChatApi(true){token}}
            val features=remember(token){NativeFeatureClient(token)}
            val fresh:suspend ()->Boolean={android.os.SystemClock.elapsedRealtime()<freshUntil}
            Box(Modifier.weight(1f).fillMaxWidth()){
                when{
                    tab=="team"&&superAdmin->PlatformTeamManagementScreen(api,member.optString("id"),fresh,true)
                    tab=="chat"&&canSupport->SupportConversationNative(support,true,true)
                    tab=="features"&&superAdmin->PlatformFeatureAdmin(features,fresh,true)
                    else->Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),verticalArrangement=Arrangement.spacedBy(12.dp)){
                        Text("LoyaltyTree Team",style=MaterialTheme.typography.headlineSmall)
                        Text(roles.sorted().joinToString(" · "))
                        if(superAdmin){Button(onClick={tab="team"}){Text("Team Management")};Button(onClick={tab="features"}){Text("Feature Controls")}}
                        if(canSupport)Button(onClick={tab="chat"}){Text("Support Inbox")}
                    }
                }
            }
            if(tab!="account")OutlinedButton(onClick={tab="account"},modifier=Modifier.padding(8.dp)){Text("Team home")}
        }
    }
}
