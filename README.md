This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
yarn dev
# or
npm run dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Bundle Component Regression Tests

Run the bundle component API tests with:

```bash
npm test -- 'src/app/api/products/[id]/bundle-items/route.test.ts'
```

These cover listing, adding, updating, and removing components, including admin
permissions and validation. Dynamic route parameters must be awaited in Next.js
16 before passing bundle or component IDs to the models.

## Product datasheet regression tests

Run the PDF-serving route tests with:

```bash
npm test -- src/app/uploads/datasheets
```

These cover asynchronous Next.js route parameters, PDF bytes and response
headers, nested paths, missing files, and file-read errors. The datasheet route
must await its parameters before resolving the uploaded file path; otherwise PDF
previews and downloads return a server error before the file is read.

## Dashboard cost drill-downs

Cost Breakdown bars open complete orders for the selected cost category and
year, month, week, or day. These lookups use cost items, independently of the
product-category lookups used by Units Sold. Year-over-year cost bars remain
aggregate-only. Order detail request failures display an error, not an empty list.

## Search Console indexing checks

The public catalog and category routes return not-found for pagination beyond the
last results page, while retaining usable empty first pages. Missing or
unpublished CMS pages signal not-found in both rendering and metadata. The
sitemap excludes reserved routes and the retired CMS slugs defined in
`src/lib/content-redirects.ts`.

Run the indexing regression tests with:

```bash
npm test -- src/lib/__tests__/seo-catalog.test.tsx
```

After deploying indexing changes:

1. Inspect representative affected URLs in Search Console using **Test live URL**.
   Check the rendered content, indexing permission, and canonical URL.
2. Confirm `/sitemap.xml` lists only intended canonical pages, then submit it in
   Search Console's Sitemaps report.
3. Start **Validate fix** for the relevant issue groups after checking affected
   examples. Request indexing for a few important corrected pages.
4. Allow Google to recrawl; deployment does not immediately update the report or
   guarantee indexing.

The Coverage overview export contains counts, not affected URLs. Export the
examples from each issue's detail report to investigate individual soft 404s,
duplicates, and non-indexed pages. Redirects, correctly canonicalized alternates,
intentionally blocked private pages, and genuinely deleted URLs are expected
exclusions. Avoid redirecting unrelated deleted pages to the catalog just to hide
404s: Google can treat irrelevant redirects as soft 404s.

## Listings (Facebook Marketplace & KSL)

`/dashboard/listings` is the single place to manage marketplace listings. Meta
has no API for posting Marketplace listings and KSL has none at all, so the old
API/browser-bot integrations (and their credentials and templates) were removed.
Posting stays manual, and everything around it is automated:

- A prioritized to-do queue per channel: take down listings whose product is out
  of stock or inactive, update listings whose catalog price changed after
  posting, renew stale listings (Marketplace 7 days, KSL 30 days), then post
  unlisted products by 180-day revenue. Kit stock comes from component stock.
- Generated title, price, description and photos per audience angle, with copy
  buttons. Saving moves on to the next item.
- Product pages show each channel's status and link straight to that product.
- The Google Shopping feed (`/api/feed/google-shopping`) is the hands-off channel
  for Google Merchant Center and Meta catalogs. It shares helpers that exclude
  Fee/Refund/Shipping/Installation line items and report manufacturer brands.

The rules live in `src/lib/marketing/listingQueue.ts` and the copy generator in
`src/lib/marketing/listingCopy.ts`. See `docs/marketing/PLAYBOOK.md` for the
marketing plan.

```bash
npm test -- src/lib/marketing
```

Databases created before this change need a one-time cleanup. It is idempotent
and removes the old API-created listings, stored marketplace credentials,
templates and unused platforms:

```bash
node src/lib/mysql/migrations/retire_listing_api_integrations.js
```

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Server Setup

1. Create Lighsail instance using Node.js template
1. Go to Namecheap and point payoffsolar.com and www.payoffsolar.com to the instance
1. Open port 80 and 443, but make port 22 only accessible from your IP
1. SSH to instance
1. Update packages
    ```
    sudo apt-get update
    sudo apt-get upgrade
    ```
1. Make directory
    ```
    sudo mkdir /opt/bitnami/projects
    sudo chown $USER /opt/bitnami/projects
    ```
1. Change to projects directory
    ```
    cd /opt/bitnami/projects
    ```
1. Clone the repo
    ```
    git clone https://github.com/mrn3/payoffsolar.git
    ```
1. Change directory
    ```
    cd payoffsolar
    ```
1. Configure environment variables using .env - use .env.example as a template
    ```
    vi .env
    ```
1. Install dependencies
    ```
    yarn install
    ```
1. Build the project
    ```
    yarn build
    ```
1. Install pm2
    ```
    sudo npm install -g pm2
    ```
1. Set up as daemon in pm2
    ```
    pm2 start "yarn start" --name "payoffsolar"
    ```
1. Set up pm2 to run on boot
    ```
    pm2 startup
    ```
1. Set up Apache - just the first half of Step 3 on https://docs.bitnami.com/general/infrastructure/nodejs/get-started/get-started/
1. Set up SSL - https://docs.bitnami.com/general/faq/administration/generate-configure-certificate-letsencrypt/
    1. Domain list []: payoffsolar.com,www.payoffsolar.com
    1. Enable HTTP to HTTPS redirection [Y/n]: Y
    1. Enable non-www to www redirection [Y/n]: n
    1. Enable www to non-www redirection [y/N]: y
    1. Do you agree to these changes? [Y/n]: Y
    1. E-mail address []: mattrobertnewman@gmail.com
    1. Do you agree to the Let's Encrypt Subscriber Agreement? [Y/n]: Y
1. Install mariadb
    ```
    sudo apt-get install mariadb-server
    sudo systemctl start mariadb.service
    ```
1. Configure mariadb
    ```
    sudo mysql_secure_installation
    ```
    1. Switch to unix_socket authentication [Y/n] n
    1. Change the root password? [Y/n] Y
    1. New password: <your-password-from-MYSQL_PASSWORD-in-.env>
    1. Re-enter new password: <your-password-from-MYSQL_PASSWORD-in-.env>
    1. Remove anonymous users? [Y/n] Y
    1. Disallow root login remotely? [Y/n] Y
    1. Remove test database and access to it? [Y/n] Y
    1. Reload privilege tables now? [Y/n] Y
1. Set up fresh database or import production dump file
    ```
    node ./scripts/setup-db.js
    OR
    scp dump.sql payoffsolarnew:/opt/bitnami/projects/payoffsolar
    mysql -u root -p payoffsolar < dump.sql
    ```
1. Copy all the files over from old server
    ```
    scp -r payoffsolarold:/opt/bitnami/projects/payoffsolar/public/uploads/ payoffsolar:/opt/bitnami/projects/payoffsolar/public/
    ```
1. Install depdencies for PDF generation
    ```
    sudo DEBIAN_FRONTEND=noninteractive apt-get install -y ca-certificates fonts-liberation libasound2 libatk-bridge2.0-0 libatk1.0-0 libc6 libcairo2 libcups2 libdbus-1-3 libexpat1 libfontconfig1 libgbm1 libglib2.0-0 libgtk-3-0 libnspr4 libnss3 libpango-1.0-0 libpangocairo-1.0-0 libstdc++6 libx11-6 libx11-xcb1 libxcb1 libxcomposite1 libxcursor1 libxdamage1 libxext6 libxfixes3 libxi6 libxrandr2 libxrender1 libxss1 libxtst6 wget xdg-utils
    ```
1. Harden server with fail2ban and other stuff - have AI properly configure this on the new server
    ```
    sudo apt-get install fail2ban
    sudo cp /etc/fail2ban/jail.conf /etc/fail2ban/jail.local
    sudo systemctl enable fail2ban
    sudo systemctl start fail2ban
    ```

## Deploy

### Automated Deployment (Recommended)

Run the deployment from the project root on your local machine:

`./deploy-remote.sh`

The deploy script will:
- Verify that the working tree is clean and the current commit is pushed
- Install dependencies and build the application locally
- Upload the `.next` artifact to the server
- Pull the matching commit and install production dependencies on the server
- Run database/upload setup without rebuilding on the server
- Atomically activate the build, restart PM2, and run a health check
- Restore the previous build if the health check fails

The local environment is used at build time, so its `NEXT_PUBLIC_*` values must
match production. Override the SSH alias or server directory with `DEPLOY_HOST`
and `DEPLOY_DIR` if needed.

### Local Development Deployment

For local development and testing:

```bash
# Production build and start
./deploy-local.sh

# Development mode with hot reload
./deploy-local.sh dev

# Show help
./deploy-local.sh --help
```

### Manual Deployment

If you prefer manual deployment or need to troubleshoot:

1. Get to directory
    ```
    cd /opt/bitnami/projects/payoffsolar
    ```
1. Pull latest changes
    ```
    git pull
    ```
1. Install dependencies
    ```
    yarn install
    ```
1. Build the project
    ```
    yarn build
    ```
1. Restart pm2
    ```
    pm2 restart payoffsolar
    ```
