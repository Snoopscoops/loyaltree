package com.loyaltytree.owner

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

internal class PlatformTeamApi(private val dedicatedAccessToken: suspend () -> String?) : PlatformTeamClient {
    private val base = "/api/v1/platform/team"

    private suspend fun token(): String {
        val value = dedicatedAccessToken().orEmpty()
        check(value.isNotBlank() && !value.startsWith("admin-token-") && value.none { it.isWhitespace() }) {
            "Dedicated team authentication required"
        }
        return value
    }

    private fun checked(result: Pair<Int, Any>): Any {
        check(result.first in 200..299) { "Team operation rejected" }
        return result.second
    }

    suspend fun currentMember(): JSONObject {
        val access = token()
        return withContext(Dispatchers.IO) {
            checked(API.get("$base/me", access)) as? JSONObject ?: error("Invalid profile")
        }
    }

    override suspend fun members(): List<PlatformTeamMember> {
        val access = token()
        return withContext(Dispatchers.IO) {
            val array = checked(API.get("$base/members", access)) as? JSONArray ?: error("Invalid directory")
            List(array.length()) { index ->
                val row = array.getJSONObject(index)
                val roles = row.getJSONArray("roles")
                PlatformTeamMember(UUID.fromString(row.getString("id")).toString(), row.getString("display_name"),
                    row.getString("email"), (0 until roles.length()).map { roles.getString(it) }.toSet(), row.getBoolean("active"))
            }
        }
    }

    override suspend fun invite(email: String, displayName: String, roles: Set<String>) {
        val access = token()
        withContext(Dispatchers.IO) {
            checked(API.post("$base/invitations", access, JSONObject().put("email",email)
                .put("display_name",displayName).put("roles",JSONArray(roles.sorted()))))
        }
    }

    override suspend fun changeMember(id: String, roles: Set<String>, active: Boolean) {
        val access = token()
        val target = UUID.fromString(id).toString()
        withContext(Dispatchers.IO) {
            checked(API.patch("$base/members/$target", access,
                JSONObject().put("roles",JSONArray(roles.sorted())).put("active",active)))
        }
    }
}
