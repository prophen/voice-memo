# Thoughtjar public memo reports

Monitor nikema@mail.grokbot.com daily and prioritize immediate threats. Open the reported thoughtjar.app link to review the public text against the rules on /support. The English filter can miss abuse and flag benign quotations. Review appeals by email.

Use the Harakumo SQL console for Thoughtjar (project 96, database 27). Substitute only a validated case UUID from the notification for CASE_ID. Check the reason and link against the case first. A blank link means the reported URL has been revoked. Deleting the memo removes its cases.

```sql
SELECT id, reason, link, removed FROM memo_reports WHERE id='CASE_ID';
```

Check for undelivered reports alongside the inbox. A failed send allows the reader to retry.

```sql
SELECT id, reason, link FROM memo_reports
WHERE notified=0 AND link IS NOT NULL AND reported_at < unixepoch()-300;
```

For a violation, revoke the current link and prevent republication of this memo.

```sql
UPDATE memo_reports SET removed=1 WHERE id='CASE_ID';
```

For an abusive publisher, revoke all their public memo and story links and block future publishing. Record the returned owner ID with the case number in a private moderation log for appeals. If already blocked, keep the original block record.

```sql
INSERT OR IGNORE INTO publication_blocks(owner_id)
SELECT m.owner_id FROM memo_reports r JOIN memos m ON m.id=r.memo_id
WHERE r.id='CASE_ID' RETURNING owner_id;
```

Confirm the link returns 404 in a fresh window. Record the decision and time privately. To reverse a mistaken removal, set removed=0 for the relevant cases. To lift a publisher block, bind the recorded owner ID as the parameter below after verifying the appeal against the private log. This works even after memo deletion. The owner must create new links.

```sql
DELETE FROM publication_blocks WHERE owner_id=? RETURNING owner_id;
```
