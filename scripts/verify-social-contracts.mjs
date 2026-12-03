import assert from "node:assert/strict";
import fs from "node:fs";

const migration = fs.readFileSync("supabase/migrations/202612020001_direct_messaging_foundation.sql", "utf8");
const growth = fs.readFileSync("supabase/migrations/202612020002_friendship_growth.sql", "utf8");
const authoritative = fs.readFileSync("supabase/migrations/202612020005_authoritative_shared_growth_state.sql", "utf8");
const taskEvents = fs.readFileSync("supabase/migrations/202612030001_friendship_streak_task_events.sql", "utf8");
const api = fs.readFileSync("supabase/functions/api/index.ts", "utf8");

for (const table of ["direct_conversations", "direct_messages", "direct_message_reactions", "direct_conversation_reads"]) {
  assert.match(migration, new RegExp(`create table if not exists public\\.${table}`), `missing ${table}`);
}
for (const table of ["friendship_streaks", "friendship_streak_checkins", "shared_goals", "friendship_milestones", "encouragements"]) {
  assert.match(growth, new RegExp(`create table if not exists public\\.${table}`), `missing ${table}`);
}
assert.match(migration, /is_direct_conversation_member/);
assert.match(migration, /check \(participant_one < participant_two\)/);
assert.match(growth, /unique \(streak_id, user_id, local_day\)/);
assert.match(authoritative, /record_friendship_checkin/);
assert.match(authoritative, /award_friendship_milestone/);
assert.match(authoritative, /friendships_award_milestone/);
assert.match(authoritative, /shared_goal_members_award_milestone/);
assert.match(taskEvents, /activities_record_friendship_streak/);
assert.match(taskEvents, /private\.record_friendship_checkin/);
assert.match(taskEvents, /message_type, event_key, streak_id/);
assert.match(taskEvents, /friendship-streak:/);
assert.match(api, /acceptedFriend/);
assert.match(api, /directMember/);
assert.match(api, /acceptedFriend\(otherId\)/);
assert.doesNotMatch(api, /friendshipStreakCheckinRoute/);
assert.match(api, /sharedGoalContributionRoute/);
console.log("Social schema and authorization contracts look present.");
