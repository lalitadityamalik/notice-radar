# Notice Radar

Turns college notices (photo, PDF or pasted text) into a deadline list for each student, and flags it when a deadline changes.

## Run locally
    npm install
    npm start        # http://localhost:3000
Photos and PDFs are read with your AWS sign-in (`us-east-1` by default). Pasted text works without AWS. Run the tests with `npm test`.

Local data is in `.data/`. Stop the app and delete that folder to start fresh.

## Deploy
    sam build
    sam deploy --guided
`UploadCode` is the code people enter to post a notice. `OfficeCode` is a separate code for the college office only. Anyone with the link can read notices.

## How it works
- **Reading:** Lambda asks a Bedrock model for structured fields. If Bedrock is unavailable, Textract reads the text and `src/parse.js` picks out the details with rules.
- **Changes:** `src/notices.js` matches a new notice to an existing one by reference number, then by title. Older copies never overwrite newer ones.
- **Trust:** notices posted with the office code are marked as confirmed. A student's copy that contradicts a confirmed notice is flagged and cannot change it. `src/trust.js` lists warning signs such as OTP or UPI requests. These are reasons to check, not proof of a fake.
- **Storage:** DynamoDB for notices, private S3 for originals.
- **Reminders:** calendar file with alerts 3 days, 1 day and 3 hours before.

To use another Bedrock model, set `BEDROCK_MODEL_ID` locally or `BedrockModelId` when deploying.

## Limits
- PDFs read by the Textract backup must be a single page. Files can be up to 4 MB.
- The rules expect English notices with day-first dates.

## Working Demo
https://3kwbnjq7uh.execute-api.us-east-1.amazonaws.com/
