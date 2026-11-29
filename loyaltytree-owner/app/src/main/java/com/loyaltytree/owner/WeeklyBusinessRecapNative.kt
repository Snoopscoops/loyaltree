package com.loyaltytree.owner

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.net.URLEncoder
import java.text.NumberFormat
import java.util.Locale

internal class WeeklyRecapApi(private val accessToken:suspend ()->String?) {
    private suspend fun get(path:String):Any {
        val token=accessToken().orEmpty()
        check(token.isNotBlank()&&!token.startsWith("admin-token-"))
        return withContext(Dispatchers.IO) {
            val result=API.get("/api/v1/weekly-recaps"+path,token)
            check(result.first in 200..299)
            result.second
        }
    }
    suspend fun archive(branch:String):List<JSONObject> {
        val rows=get("?branch="+URLEncoder.encode(branch,"UTF-8")) as JSONArray
        return List(rows.length()){rows.getJSONObject(it)}
    }
    suspend fun report(id:String):JSONObject =
        (get("/"+UUID.fromString(id).toString()) as JSONObject).getJSONObject("report")
}

private fun recapMoney(value:Long):String = NumberFormat.getCurrencyInstance(Locale("en","PH")).format(value/100.0)

@Composable
internal fun WeeklyBusinessRecapNative(api:WeeklyRecapApi?,branch:String="",enabled:Boolean=false) {
    if(!enabled||api==null){Text("Weekly recaps are not enabled.");return}
    var archive by remember(api,branch){mutableStateOf(emptyList<JSONObject>())}
    var selected by remember(api,branch){mutableStateOf("")}
    var report by remember(api,branch){mutableStateOf<JSONObject?>(null)}
    var error by remember(api,branch){mutableStateOf("")}
    var loading by remember(api,branch){mutableStateOf(false)}
    LaunchedEffect(api,branch) {
        loading=true;error="";report=null
        try {archive=api.archive(branch);selected=archive.firstOrNull()?.optString("id").orEmpty()}
        catch(c:CancellationException){throw c}
        catch(_:Exception){error="Could not load weekly reports."}
        finally{loading=false}
    }
    LaunchedEffect(api,branch,selected) {
        report=null
        if(selected.isNotBlank()) {
            loading=true;error=""
            try{report=api.report(selected)}
            catch(c:CancellationException){throw c}
            catch(_:Exception){error="Report unavailable."}
            finally{loading=false}
        }
    }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val columns=if(maxWidth>=720.dp)3 else 2
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),verticalArrangement=Arrangement.spacedBy(12.dp)) {
            Text("LOYALTYTREE INTELLIGENCE",style=MaterialTheme.typography.labelMedium)
            Text("Your Week in Business",style=MaterialTheme.typography.headlineMedium)
            Text("Weekly Business Recap · Philippine time")
            if(loading) LinearProgressIndicator(Modifier.fillMaxWidth())
            if(error.isNotBlank()) Text(error,color=MaterialTheme.colorScheme.error)
            if(archive.isEmpty()&&!loading&&error.isBlank()) Text("No reports published.")
            var expanded by remember(api,branch){mutableStateOf(false)}
            Box {
                OutlinedButton(onClick={expanded=true},enabled=archive.isNotEmpty()) {
                    Text(archive.firstOrNull{it.optString("id")==selected}?.optString("week_start")?:"Select report week")
                }
                DropdownMenu(expanded=expanded,onDismissRequest={expanded=false}) {
                    archive.forEach { row -> DropdownMenuItem(text={Text("Week of "+row.optString("week_start"))},onClick={selected=row.getString("id");expanded=false}) }
                }
            }
            report?.let { data ->
                val metrics=listOf("revenue_centavos" to "Confirmed cash sales","completed_orders" to "Completed orders","enrollments" to "New loyalty members","repeat_buyers" to "Repeat buyers","redemptions" to "Redemptions","average_order_centavos" to "Average cash order")
                metrics.chunked(columns).forEach { group ->
                    Row(horizontalArrangement=Arrangement.spacedBy(8.dp)) {
                        group.forEach { (key,label) ->
                            Card(Modifier.weight(1f)) {
                                Column(Modifier.padding(12.dp)) {
                                    Text(label,style=MaterialTheme.typography.labelMedium)
                                    val value=if(!data.has(key)||data.isNull(key)) "Unavailable" else if(key.endsWith("_centavos")) recapMoney(data.getLong(key)) else data.getLong(key).toString()
                                    Text(value,style=MaterialTheme.typography.titleLarge)
                                    val delta=data.optJSONObject("comparisons")?.optJSONObject(key)
                                    if(delta!=null&&delta.has("percent")&&!delta.isNull("percent")) Text(delta.optString("percent")+"% vs previous week",style=MaterialTheme.typography.bodySmall)
                                }
                            }
                        }
                        repeat(columns-group.size){Spacer(Modifier.weight(1f))}
                    }
                }
                Text("Daily confirmed cash sales",style=MaterialTheme.typography.titleLarge)
                val daily=data.optJSONObject("daily_revenue")
                if(daily==null) Text("Sales data unavailable.") else {
                    val keys=daily.keys().asSequence().toList().sorted()
                    val max=keys.maxOfOrNull{daily.getLong(it)}?.coerceAtLeast(1L)?:1L
                    keys.forEach { day ->
                        Text(day+" · "+recapMoney(daily.getLong(day)))
                        LinearProgressIndicator(progress={ (daily.getLong(day).toDouble()/max).toFloat().coerceIn(0f,1f)},modifier=Modifier.fillMaxWidth())
                    }
                }
                Text("Top products by quantity",style=MaterialTheme.typography.titleLarge)
                val products=data.optJSONArray("top_products")
                if(products==null) Text("Product data unavailable.") else if(products.length()==0) Text("No recorded products.") else repeat(products.length()){i->
                    val p=products.getJSONObject(i)
                    Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween){Text(p.optString("name"),Modifier.weight(1f));Text(p.optString("quantity")+" sold")}
                }
                Text("Revenue basis: "+data.optString("revenue_basis")+". Unavailable figures are not treated as zero.",style=MaterialTheme.typography.bodySmall)
            }
        }
    }
}
