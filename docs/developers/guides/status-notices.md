---
id: status-notices
title: Status notices
line: Read, dismiss, post
status: ready
---
Platform notices tell organizations about an incident. Read them for one organization, close one for a person, and, with a platform key, post and close them. The public page at [status](/developers/status) shows platform-wide notes only; a note aimed at named organizations is never on it.

## Read an organization's notices

`GET /orgs/{id}/notices` needs `org:read`. It lists every open note the organization may see: platform-wide ones, and ones aimed at it. A note aimed at it has `audience: "org"` and never says who else got it.

{{run read-notices}}

Each note has `status` (`investigating`, `identified`, `monitoring` or `resolved`), `impact` (`notice`, `degraded` or `outage`) and `updates`, newest first, at most 20. `note` is the latest update's text. `dismissed` says whether this person closed it; `dismissible` is false for an open outage.

## Dismiss a notice

`PUT /orgs/{id}/notices/{noticeId}/dismissal` closes a notice for the signed-in person until it has a new update. Send the `updateId` you saw. A key cannot call it: a dismissal belongs to a person.

```json
{ "updateId": "0193a1b2-7c00-7000-8000-0000000000c1" }
```

A notice that gained an update since is `409` [NOTICE_CHANGED](/developers/errors/NOTICE_CHANGED): read the list again. An open outage is `409` [NOTICE_NOT_DISMISSABLE](/developers/errors/NOTICE_NOT_DISMISSABLE).

## Post a note

The routes below need a platform key with `platform:status`. `GET /status/incidents` lists notes with their updates and target organizations.

`POST /status/incidents` opens a note. `note` is the first update. Without `audience` the note is platform-wide; `{ "kind": "orgs", "orgIds": [...] }` aims it at 1 to 50 organizations. The audience kind cannot change later.

```json
{
  "title": "Wallet pass updates delayed",
  "note": "Apple is slow to accept updates. Passes refresh late.",
  "component": "apple_push",
  "impact": "degraded",
  "status": "investigating",
  "audience": { "kind": "all" }
}
```

A title or update that contains an organization's name is `422` [INCIDENT_NAMES_ORG](/developers/errors/INCIDENT_NAMES_ORG), unless the note is aimed at that one organization.

## Update, resolve, edit, withdraw

- `POST /status/incidents/{id}/updates` takes `status`, `body` and optionally `impact`; the default is the current impact. A note holds 50 updates: past that is `409` [INCIDENT_UPDATES_FULL](/developers/errors/INCIDENT_UPDATES_FULL). A resolved note is `409` [INCIDENT_RESOLVED](/developers/errors/INCIDENT_RESOLVED).
- `POST /status/incidents/{id}/resolve` takes an optional `body`; the default is `Resolved.`
- `PATCH /status/incidents/{id}` changes the title, or the organizations of an open targeted note. Widening to everyone is [INCIDENT_AUDIENCE_FIXED](/developers/errors/INCIDENT_AUDIENCE_FIXED): withdraw it and open a platform-wide note.
- `PATCH /status/incidents/{id}/updates/{updateId}` changes an update's `body`, within 24 hours of posting. Later is [INCIDENT_EDIT_CLOSED](/developers/errors/INCIDENT_EDIT_CLOSED).
- `POST /status/incidents/{id}/withdraw` removes a note from every surface. It cannot be undone.

## Read the public page as JSON

`GET /developers/status.json` needs no key. Each incident carries `status`, `updatedAt` and `updates`. Times are Unix milliseconds. The page shows them in America/Los_Angeles; the JSON does not convert.

## Result

`GET /orgs/{id}/notices` lists the open notes for the organization, each with its `updates`. The same note on `GET /developers/status.json` appears only if its audience is everyone.
