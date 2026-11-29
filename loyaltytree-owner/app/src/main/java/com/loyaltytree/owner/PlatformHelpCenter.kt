package com.loyaltytree.owner

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

internal data class PlatformReleaseNote(val id:String,val title:String,val date:String,val body:String,val audiences:Set<String>,val feature:String?,val published:Boolean)
private data class HelpTopic(val title:String,val text:String,val audience:Set<String>,val feature:String?=null)
private val platformHelpTopics=listOf(
    HelpTopic("Point of Intelligence","Review customer activity, products and branch trends using the date and branch filters.",setOf("merchant")),
    HelpTopic("Staff Intelligence","Review staff order activity and attendance where authorized. Corrections require permission.",setOf("merchant")),
    HelpTopic("Chat with LoyaltyTree Team","Select a category and describe your concern. Never share passwords or one-time codes.",setOf("merchant"),"support_chat"),
    HelpTopic("Support Inbox","Review authorized conversations. Roles determine reply, assignment and internal note permissions.",setOf("team"),"support_chat"),
    HelpTopic("Weekly Business Recaps","Open a published report covering the previous Saturday–Friday. Missing figures are unavailable, not zero.",setOf("merchant"),"weekly_recaps"),
    HelpTopic("Notification Center","Review notifications and open the associated screen. Access is verified again.",setOf("merchant","team"),"notification_center"),
    HelpTopic("Team Management","Authorized administrators invite staff and assign roles. Sensitive changes require fresh authentication.",setOf("team"),"team_management"),
    HelpTopic("Account security","Use your own account and sign out on shared devices.",setOf("merchant","team"))
)

@Composable
internal fun PlatformHelpCenter(audience:String,enabled:Boolean=false,features:Map<String,Boolean> = emptyMap(),
    notes:List<PlatformReleaseNote> = emptyList(),onSupport:(()->Unit)?=null) {
    if(!enabled)return
    var query by remember(audience){mutableStateOf("")}
    var news by remember(audience){mutableStateOf(false)}
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),verticalArrangement=Arrangement.spacedBy(12.dp)){
        Text("Help Center",style=MaterialTheme.typography.headlineSmall)
        Row(horizontalArrangement=Arrangement.spacedBy(8.dp)){
            FilterChip(selected=!news,onClick={news=false},label={Text("Help articles")})
            FilterChip(selected=news,onClick={news=true},label={Text("What's New")})
        }
        if(news){
            val published=notes.filter{it.published&&audience in it.audiences&&(it.feature==null||features[it.feature]==true)}
            if(published.isEmpty())Text("No published updates available.")
            published.forEach{note->Card(Modifier.fillMaxWidth()){Column(Modifier.padding(14.dp)){Text(note.title,style=MaterialTheme.typography.titleMedium);Text(note.date);Text(note.body)}}}
        }else{
            OutlinedTextField(query,{query=it},label={Text("Search help articles")},modifier=Modifier.fillMaxWidth())
            val topics=platformHelpTopics.filter{audience in it.audience&&(it.feature==null||features[it.feature]==true)&&(it.title+" "+it.text).contains(query.trim(),true)}
            if(topics.isEmpty())Text("No matching articles.")
            topics.forEach{topic->Card(Modifier.fillMaxWidth()){Column(Modifier.padding(14.dp)){Text(topic.title,style=MaterialTheme.typography.titleMedium);Text(topic.text)}}}
        }
        if(audience=="merchant"&&features["support_chat"]==true&&onSupport!=null)Button(onClick=onSupport){Text("Chat with LoyaltyTree Team")}
    }
}
