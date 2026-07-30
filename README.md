# Northern Warriors Backend

Express + MongoDB + Cloudinary backend for Northern Warriors Academy.

## Render Deployment

1. Create a new **Web Service** on [render.com](https://render.com)
2. Connect this GitHub repo
3. Settings:
   - **Build Command**: `npm install`
   - **Start Command**: `node server.js`
4. Add these **Environment Variables** in Render dashboard:

| Variable | Description |
|----------|-------------|
| `DATABASE_URL` | MongoDB connection string |
| `JWT_SECRET` | Secret for JWT token signing |
| `CLOUD_NAME` | Cloudinary cloud name |
| `API_KEY` | Cloudinary API key |
| `API_SECRET` | Cloudinary API secret |
| `RAZORPAY_KEY` | Razorpay key ID |
| `RAZORPAY_SECRET` | Razorpay key secret |
| `MAIL_HOST` | SMTP host (e.g. smtp.gmail.com) |
| `MAIL_USER` | Email address |
| `MAIL_PASS` | Email app password |

5. Deploy! Render gives you a URL like `https://nw-backend.onrender.com`

## API Routes

- `/api/v1/auth` — User auth (login, signup, OTP)
- `/api/v1/profile` — User profile management
- `/api/v1/payment` — Razorpay payments
- `/api/v1/course` — Courses & categories

## Health Check

`GET /` returns "Everything is OK"
