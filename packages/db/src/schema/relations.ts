import { relations } from "drizzle-orm";
import { agentRuns, auditLogs, watchlistItems } from "./audit.ts";
import { oauthConnections, providerConfigs, sessions, users, workspaces, workspaceSettings } from "./auth.ts";
import { companies, contactPoints, opportunities, people, warmPaths } from "./entities.ts";
import { evidence, feedbackEvents, personDossiers, scores, signals } from "./intelligence.ts";
import { followUpTasks, messages, replies, sequences, suppressionList, threads } from "./outreach.ts";
import { peopleSearchResults, peopleSearchRuns } from "./people-search.ts";
import { targetProfiles, userProfiles } from "./profiles.ts";

export const workspaceRelations = relations(workspaces, ({ one, many }) => ({
  settings: one(workspaceSettings),
  users: many(users),
  sessions: many(sessions),
  providerConfigs: many(providerConfigs),
  oauthConnections: many(oauthConnections),
  userProfiles: many(userProfiles),
  targetProfiles: many(targetProfiles),
  companies: many(companies),
  opportunities: many(opportunities),
  people: many(people),
  contactPoints: many(contactPoints),
  warmPaths: many(warmPaths),
  evidence: many(evidence),
  signals: many(signals),
  personDossiers: many(personDossiers),
  scores: many(scores),
  feedbackEvents: many(feedbackEvents),
  sequences: many(sequences),
  threads: many(threads),
  messages: many(messages),
  replies: many(replies),
  followUpTasks: many(followUpTasks),
  suppressionList: many(suppressionList),
  agentRuns: many(agentRuns),
  auditLogs: many(auditLogs),
  watchlistItems: many(watchlistItems),
  peopleSearchRuns: many(peopleSearchRuns),
  peopleSearchResults: many(peopleSearchResults),
}));

export const workspaceSettingsRelations = relations(workspaceSettings, ({ one }) => ({
  workspace: one(workspaces, { fields: [workspaceSettings.workspaceId], references: [workspaces.id] }),
}));

export const usersRelations = relations(users, ({ one, many }) => ({
  workspace: one(workspaces, { fields: [users.workspaceId], references: [workspaces.id] }),
  sessions: many(sessions),
  oauthConnections: many(oauthConnections),
  userProfiles: many(userProfiles),
  targetProfiles: many(targetProfiles),
  feedbackEvents: many(feedbackEvents),
  approvedMessages: many(messages),
  auditLogs: many(auditLogs),
}));

export const sessionsRelations = relations(sessions, ({ one }) => ({
  workspace: one(workspaces, { fields: [sessions.workspaceId], references: [workspaces.id] }),
  user: one(users, { fields: [sessions.userId], references: [users.id] }),
}));

export const providerConfigsRelations = relations(providerConfigs, ({ one }) => ({
  workspace: one(workspaces, { fields: [providerConfigs.workspaceId], references: [workspaces.id] }),
}));

export const oauthConnectionsRelations = relations(oauthConnections, ({ one }) => ({
  workspace: one(workspaces, { fields: [oauthConnections.workspaceId], references: [workspaces.id] }),
  user: one(users, { fields: [oauthConnections.userId], references: [users.id] }),
}));

export const userProfilesRelations = relations(userProfiles, ({ one }) => ({
  workspace: one(workspaces, { fields: [userProfiles.workspaceId], references: [workspaces.id] }),
  user: one(users, { fields: [userProfiles.userId], references: [users.id] }),
}));

export const targetProfilesRelations = relations(targetProfiles, ({ one }) => ({
  workspace: one(workspaces, { fields: [targetProfiles.workspaceId], references: [workspaces.id] }),
  user: one(users, { fields: [targetProfiles.userId], references: [users.id] }),
}));

export const companiesRelations = relations(companies, ({ one, many }) => ({
  workspace: one(workspaces, { fields: [companies.workspaceId], references: [workspaces.id] }),
  opportunities: many(opportunities),
  people: many(people),
  signals: many(signals),
  warmPaths: many(warmPaths),
  watchlistItems: many(watchlistItems),
}));

export const opportunitiesRelations = relations(opportunities, ({ one, many }) => ({
  workspace: one(workspaces, { fields: [opportunities.workspaceId], references: [workspaces.id] }),
  company: one(companies, { fields: [opportunities.companyId], references: [companies.id] }),
  dossiers: many(personDossiers),
  scores: many(scores),
  feedbackEvents: many(feedbackEvents),
  sequences: many(sequences),
}));

export const peopleRelations = relations(people, ({ one, many }) => ({
  workspace: one(workspaces, { fields: [people.workspaceId], references: [workspaces.id] }),
  company: one(companies, { fields: [people.companyId], references: [companies.id] }),
  contactPoints: many(contactPoints),
  warmPaths: many(warmPaths),
  signals: many(signals),
  dossiers: many(personDossiers),
  feedbackEvents: many(feedbackEvents),
  sequences: many(sequences),
  threads: many(threads),
  followUpTasks: many(followUpTasks),
  suppressions: many(suppressionList),
  searchResults: many(peopleSearchResults),
}));

export const peopleSearchRunsRelations = relations(peopleSearchRuns, ({ one, many }) => ({
  workspace: one(workspaces, { fields: [peopleSearchRuns.workspaceId], references: [workspaces.id] }),
  user: one(users, { fields: [peopleSearchRuns.userId], references: [users.id] }),
  opportunity: one(opportunities, { fields: [peopleSearchRuns.opportunityId], references: [opportunities.id] }),
  results: many(peopleSearchResults),
}));

export const peopleSearchResultsRelations = relations(peopleSearchResults, ({ one }) => ({
  workspace: one(workspaces, { fields: [peopleSearchResults.workspaceId], references: [workspaces.id] }),
  run: one(peopleSearchRuns, { fields: [peopleSearchResults.runId], references: [peopleSearchRuns.id] }),
  person: one(people, { fields: [peopleSearchResults.personId], references: [people.id] }),
  evidence: one(evidence, { fields: [peopleSearchResults.evidenceId], references: [evidence.id] }),
}));

export const contactPointsRelations = relations(contactPoints, ({ one }) => ({
  workspace: one(workspaces, { fields: [contactPoints.workspaceId], references: [workspaces.id] }),
  person: one(people, { fields: [contactPoints.personId], references: [people.id] }),
  sourceEvidence: one(evidence, { fields: [contactPoints.sourceEvidenceId], references: [evidence.id] }),
}));

export const warmPathsRelations = relations(warmPaths, ({ one }) => ({
  workspace: one(workspaces, { fields: [warmPaths.workspaceId], references: [workspaces.id] }),
  targetCompany: one(companies, { fields: [warmPaths.targetCompanyId], references: [companies.id] }),
  targetPerson: one(people, { fields: [warmPaths.targetPersonId], references: [people.id] }),
  evidence: one(evidence, { fields: [warmPaths.evidenceId], references: [evidence.id] }),
}));

export const evidenceRelations = relations(evidence, ({ one, many }) => ({
  workspace: one(workspaces, { fields: [evidence.workspaceId], references: [workspaces.id] }),
  contactPoints: many(contactPoints),
  warmPaths: many(warmPaths),
  signals: many(signals),
}));

export const signalsRelations = relations(signals, ({ one }) => ({
  workspace: one(workspaces, { fields: [signals.workspaceId], references: [workspaces.id] }),
  company: one(companies, { fields: [signals.companyId], references: [companies.id] }),
  person: one(people, { fields: [signals.personId], references: [people.id] }),
  evidence: one(evidence, { fields: [signals.evidenceId], references: [evidence.id] }),
}));

export const personDossiersRelations = relations(personDossiers, ({ one, many }) => ({
  workspace: one(workspaces, { fields: [personDossiers.workspaceId], references: [workspaces.id] }),
  person: one(people, { fields: [personDossiers.personId], references: [people.id] }),
  opportunity: one(opportunities, { fields: [personDossiers.opportunityId], references: [opportunities.id] }),
  sequences: many(sequences),
  messages: many(messages),
}));

export const scoresRelations = relations(scores, ({ one }) => ({
  workspace: one(workspaces, { fields: [scores.workspaceId], references: [workspaces.id] }),
  opportunity: one(opportunities, { fields: [scores.opportunityId], references: [opportunities.id] }),
}));

export const feedbackEventsRelations = relations(feedbackEvents, ({ one }) => ({
  workspace: one(workspaces, { fields: [feedbackEvents.workspaceId], references: [workspaces.id] }),
  user: one(users, { fields: [feedbackEvents.userId], references: [users.id] }),
  opportunity: one(opportunities, { fields: [feedbackEvents.opportunityId], references: [opportunities.id] }),
  person: one(people, { fields: [feedbackEvents.personId], references: [people.id] }),
}));

export const sequencesRelations = relations(sequences, ({ one, many }) => ({
  workspace: one(workspaces, { fields: [sequences.workspaceId], references: [workspaces.id] }),
  opportunity: one(opportunities, { fields: [sequences.opportunityId], references: [opportunities.id] }),
  person: one(people, { fields: [sequences.personId], references: [people.id] }),
  dossier: one(personDossiers, { fields: [sequences.dossierId], references: [personDossiers.id] }),
  threads: many(threads),
  messages: many(messages),
}));

export const threadsRelations = relations(threads, ({ one, many }) => ({
  workspace: one(workspaces, { fields: [threads.workspaceId], references: [workspaces.id] }),
  sequence: one(sequences, { fields: [threads.sequenceId], references: [sequences.id] }),
  person: one(people, { fields: [threads.personId], references: [people.id] }),
  messages: many(messages),
  replies: many(replies),
  followUpTasks: many(followUpTasks),
}));

export const messagesRelations = relations(messages, ({ one, many }) => ({
  workspace: one(workspaces, { fields: [messages.workspaceId], references: [workspaces.id] }),
  thread: one(threads, { fields: [messages.threadId], references: [threads.id] }),
  sequence: one(sequences, { fields: [messages.sequenceId], references: [sequences.id] }),
  dossier: one(personDossiers, { fields: [messages.dossierId], references: [personDossiers.id] }),
  approvedByUser: one(users, { fields: [messages.approvedByUserId], references: [users.id] }),
  replies: many(replies),
}));

export const repliesRelations = relations(replies, ({ one }) => ({
  workspace: one(workspaces, { fields: [replies.workspaceId], references: [workspaces.id] }),
  thread: one(threads, { fields: [replies.threadId], references: [threads.id] }),
  message: one(messages, { fields: [replies.messageId], references: [messages.id] }),
}));

export const followUpTasksRelations = relations(followUpTasks, ({ one }) => ({
  workspace: one(workspaces, { fields: [followUpTasks.workspaceId], references: [workspaces.id] }),
  thread: one(threads, { fields: [followUpTasks.threadId], references: [threads.id] }),
  person: one(people, { fields: [followUpTasks.personId], references: [people.id] }),
}));

export const suppressionListRelations = relations(suppressionList, ({ one }) => ({
  workspace: one(workspaces, { fields: [suppressionList.workspaceId], references: [workspaces.id] }),
  person: one(people, { fields: [suppressionList.personId], references: [people.id] }),
}));

export const agentRunsRelations = relations(agentRuns, ({ one }) => ({
  workspace: one(workspaces, { fields: [agentRuns.workspaceId], references: [workspaces.id] }),
}));

export const auditLogsRelations = relations(auditLogs, ({ one }) => ({
  workspace: one(workspaces, { fields: [auditLogs.workspaceId], references: [workspaces.id] }),
  actorUser: one(users, { fields: [auditLogs.actorUserId], references: [users.id] }),
}));

export const watchlistItemsRelations = relations(watchlistItems, ({ one }) => ({
  workspace: one(workspaces, { fields: [watchlistItems.workspaceId], references: [workspaces.id] }),
  company: one(companies, { fields: [watchlistItems.companyId], references: [companies.id] }),
}));
