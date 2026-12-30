import {defineConfig,devices} from '@playwright/test';
if(!process.env.TEST_DATABASE_URL||process.env.DATABASE_URL!==process.env.TEST_DATABASE_URL)throw new Error('Browser tests require an isolated migrated test database (DATABASE_URL must equal TEST_DATABASE_URL).');
// Keep browser fixtures independent of local mail credentials and provider accounts.
const backendEnv = {
  NODE_ENV: 'test',
  COD_TEST_ENABLED: 'false', SHIPPING_TEST_ENABLED: 'false',
  AUTH_EMAIL_PRODUCTION_ENABLED: 'false',
  ORDER_EMAIL_TEST_ENABLED: 'false',
  ORDER_WHATSAPP_TEST_ENABLED: 'false',
  SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '', SMTP_FROM: '',
  RAZORPAY_KEY_ID: '', RAZORPAY_KEY_SECRET: '', RAZORPAY_WEBHOOK_SECRET: ''
};
export default defineConfig({testDir:'./tests/browser',fullyParallel:false,workers:1,timeout:30000,retries:0,use:{baseURL:'http://localhost:5173',trace:'retain-on-failure',screenshot:'only-on-failure'},projects:[{name:'desktop',use:{...devices['Desktop Chrome']}},{name:'mobile',use:{...devices['Pixel 7']}}],webServer:[{command:'npm run start -w backend',env:backendEnv,url:'http://127.0.0.1:3001/api/health',reuseExistingServer:false,timeout:60000},{command:'npm run preview -w frontend -- --host localhost --port 5173 --strictPort',url:'http://localhost:5173',reuseExistingServer:false,timeout:60000}]});
