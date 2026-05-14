# FiveNutrition - E-Commerce Platform for Sports Supplements

FiveNutrition is a full-featured, modern B2C e-commerce platform specialized in sports nutritional supplements. Built with Node.js, Express, and EJS, it offers a robust management system for products, orders, and customers, optimized for the Moroccan market.

![License](https://img.shields.io/badge/license-MIT-blue.svg)
![Node Version](https://img.shields.io/badge/node-%3E%3D14.0.0-green.svg)

## 🚀 Key Features

### 🛒 Customer Experience
- **Advanced Product Catalog:** Filter by category, objective (Mass Gain, Cutting, etc.), and search.
- **Dynamic Cart & Checkout:** Seamless shopping experience with AJAX updates.
- **Express Checkout:** One-click purchase feature for fast lead capture.
- **Wishlist:** Save favorite products for later.
- **Order Tracking:** Real-time tracking for guests and registered users.
- **Customer Reviews:** Star rating system with admin moderation.
- **Responsive Design:** Fully optimized for mobile, tablet, and desktop.

### 🔐 Administrative Backend
- **Dashboard:** Real-time stats on revenue, profit margins, and orders.
- **Product Management:** Full CRUD with automated image optimization (Sharp/WebP).
- **Variant Support:** Manage weights and flavors easily.
- **Stock Management:** Low stock alerts and automated inventory tracking.
- **Order Management:** Update order statuses, print invoices, and export customer data.
- **Marketing Tools:** Coupon code system and newsletter subscriber management.

### 🛡️ Security & Performance
- **Image Optimization:** Automatic conversion to WebP and resizing for fast loading.
- **Security Headers:** Implemented with Helmet.js.
- **Rate Limiting:** Protection against brute force and spam.
- **SEO Optimized:** Meta tags, semantic HTML, and clean URLs.

## 🛠️ Technology Stack
- **Backend:** Node.js, Express.js
- **Database:** SQLite (Better-sqlite3)
- **Templating:** EJS
- **Styling:** CSS3 (Custom design system)
- **Utilities:** Sharp (Image processing), Bcrypt.js (Security), Lucide (Icons)

## 📦 Installation

1. **Clone the repository:**
   ```bash
   git clone https://github.com/your-username/fivenutrition.git
   cd fivenutrition
   ```

2. **Install dependencies:**
   ```bash
   npm install
   ```

3. **Configure Environment:**
   Create a `.env` file in the root directory:
   ```env
   PORT=3000
   ADMIN_EMAIL=admin@fivenutrition.com
   ADMIN_PASSWORD=YourSecurePassword
   SESSION_SECRET=your_random_secret
   ```

4. **Start the application:**
   ```bash
   npm start
   ```
   *The database will be automatically initialized and seeded with demo data on the first run.*

## 👤 Admin Access
By default, the system creates an admin account using the credentials in your `.env` file. You can access the dashboard at `/admin`.

## 📄 License
This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

---
*Developed for professional demonstration as a complete E-Commerce solution.*
