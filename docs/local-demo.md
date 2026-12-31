# Local dummy data and live deployment

The local demo runs on **http://localhost:3100**, using a separate `opendojo_demo` PostgreSQL database and login. It does not copy your live organization or use its credentials. A yellow **LOCAL DEMO** banner identifies every demo screen.

## Start testing

Install dependencies, have Bun available, and have PostgreSQL running on your computer. Then, from the project directory:

```powershell
pnpm demo:setup
pnpm demo:dev
```

Setup uses the local PostgreSQL administrator connection in `.env` only to create a separate database and restricted login. It refuses remote servers. If `.env` points to your live server, supply a local administrator connection in this PowerShell session:

```powershell
$env:DEMO_ADMIN_DATABASE_URL = 'postgresql://postgres:YOUR_LOCAL_PASSWORD@localhost:5432/postgres'
pnpm demo:setup
pnpm demo:dev
```

Open http://localhost:3100/auth/login. These accounts exist **only in the demo database**:

| Account | Login | Password |
| --- | --- | --- |
| Owner | `owner@demo.example.test` | `OpenDojoDemo123!` |
| Central dojo administrator | `branch@demo.example.test` | `OpenDojoDemo123!` |
| Student, at `/portal/login` | `demo.student` | `OpenDojoDemo123!` |

The examples include two dojos, eight students, monthly tuition payments, a camp, an organization student with full payment, another with a deposit, an unpaid booking, a waiting-list booking, outside applications, a fee package, supplier bills/payments and sponsorship.

In **Events & camps → Demo Open Karate Camp**:

1. Use **Add organization student** to add one of the remaining students. The administrator chooses a package and records participation consent. This creates an event booking.
2. Open **Invite links & requests**, copy the general or package link, and open it in a private browser window to test an outside application without an account.
3. Approve that application. The participant stays an event record and does not become a dojo student or receive a portal account.
4. Open **Finance → Participant payments**, select **Collect payment**, and enter the actual amount received. Instalments leave a visible balance and produce event receipts.
5. Cancel a paid booking in Participants with the appropriate retained fee. Return its credit in Finance against the original payment.
6. Use **Supplier costs** to add bills, then **Pay supplier** to record settlements. **Event result & other income** shows the budget, cash and provisional result separately.

Setup applies outstanding schema migrations and seeds an empty demo once. Running `pnpm demo:setup` or `pnpm demo:seed` again keeps existing dummy data and local edits. It does not reset or delete a database. Stop the demo with Ctrl+C.

## Isolation

- Demo runtime always connects as `opendojo_demo` to the loopback `opendojo_demo` database. A remote address, another database or administrator login is rejected.
- A normal development server also refuses remote database connections, so `pnpm dev` cannot silently connect to a live remote database from `.env`. Use `demo:dev` for dummy-data testing.
- The dedicated database login has no superuser, database-creation or role-creation permissions.
- The demo serves its own public directory. The launcher copies bundled assets into it while excluding regular uploads. Uploads are written to `.data/demo/public/uploads`. File reads, PDF images and deletions use the same directory. A missing demo upload cannot fall back to a regular upload.
- Demo sessions have a separate secret and cookie name. The launcher clears inherited live email, push, tenant-routing and payment-provider settings. Email and push delivery are also disabled in demo code.
- Nuxt loads an intentionally empty dotenv file for the demo, rather than the project's `.env`.
- Demo configuration, uploads and secrets are under ignored `.data/`. Demo build files use `.nuxt-demo/`. Git and Docker exclude these directories.

## Deploy application code to your server

Commit and deploy the source changes through your normal Git workflow. On the server, keep its existing production `DATABASE_URL`, session secret, upload storage and service credentials in the server environment. Do not copy `.env` or `.data/` from your computer. No demo data is included in SQL migrations or application startup.

```sh
pnpm install --frozen-lockfile
pnpm migrations:migrate
pnpm build
# Restart your existing application service using its normal production environment.
```

Use your established deployment process for the restart. Do not run `demo:setup`, `demo:seed` or `demo:dev` on the live server. The normal application rejects a connection using the dedicated demo database name or login.

To verify upload and database isolation while the demo is running:

```sh
bun --no-env-file run tests/demo-isolation.integration.ts
```
