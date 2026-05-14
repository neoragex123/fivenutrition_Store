const nodemailer = require('nodemailer');

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST || 'smtp.gmail.com',
  port: process.env.SMTP_PORT || 587,
  secure: process.env.SMTP_SECURE === 'true', // true for 465, false for other ports
  auth: {
    user: process.env.SMTP_USER || 'votre.email@gmail.com',
    pass: process.env.SMTP_PASS || 'votre_mot_de_passe_d_application'
  }
});

const sendOrderConfirmationEmail = async (order, items, userEmail) => {
  if (!userEmail) return;
  
  let itemsHtml = items.map(item => `
    <tr>
      <td style="padding: 10px; border-bottom: 1px solid #eee;">${item.product_name} (${item.variant_info || ''})</td>
      <td style="padding: 10px; border-bottom: 1px solid #eee;">${item.quantity}</td>
      <td style="padding: 10px; border-bottom: 1px solid #eee;">${item.total_price.toFixed(2)} DH</td>
    </tr>
  `).join('');

  const mailOptions = {
    from: `"FiveNutrition" <${process.env.SMTP_USER || 'votre.email@gmail.com'}>`,
    to: userEmail,
    subject: `Confirmation de votre commande #${order.order_number}`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #333;">
        <h2 style="color: #FF5100;">Merci pour votre commande !</h2>
        <p>Bonjour ${order.first_name},</p>
        <p>Nous avons bien reçu votre commande <strong>#${order.order_number}</strong>. Elle est actuellement en cours de préparation.</p>
        
        <h3>Détails de la commande :</h3>
        <table style="width: 100%; border-collapse: collapse;">
          <thead>
            <tr style="background-color: #f8f9fa;">
              <th style="padding: 10px; text-align: left;">Produit</th>
              <th style="padding: 10px; text-align: left;">Qté</th>
              <th style="padding: 10px; text-align: left;">Total</th>
            </tr>
          </thead>
          <tbody>
            ${itemsHtml}
          </tbody>
          <tfoot>
            <tr>
              <td colspan="2" style="padding: 10px; text-align: right; font-weight: bold;">Total (livraison incluse) :</td>
              <td style="padding: 10px; font-weight: bold; color: #FF5100;">${order.total_amount.toFixed(2)} DH</td>
            </tr>
          </tfoot>
        </table>
        
        <p style="margin-top: 20px;"><strong>Paiement à la livraison :</strong> Veuillez préparer le montant exact lors de la réception.</p>
        <p>Si vous avez des questions, n'hésitez pas à nous contacter.</p>
        <br>
        <p>L'équipe FiveNutrition</p>
      </div>
    `
  };

  try {
    const info = await transporter.sendMail(mailOptions);
    console.log('Email de confirmation envoyé: %s', info.messageId);
  } catch (error) {
    console.error('Erreur lors de l\'envoi de l\'email:', error);
  }
};

const sendOrderStatusEmail = async (order, userEmail) => {
  if (!userEmail) return;

  let statusText = '';
  switch(order.status) {
    case 'shipped': statusText = 'a été expédiée et est en route vers vous'; break;
    case 'delivered': statusText = 'a été livrée. Merci de votre confiance'; break;
    case 'cancelled': statusText = 'a été annulée'; break;
    default: return; // Don't send email for pending
  }

  const mailOptions = {
    from: `"FiveNutrition" <${process.env.SMTP_USER || 'votre.email@gmail.com'}>`,
    to: userEmail,
    subject: `Mise à jour de votre commande #${order.order_number}`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #333;">
        <h2 style="color: #FF5100;">Mise à jour de votre commande</h2>
        <p>Bonjour ${order.first_name},</p>
        <p>Votre commande <strong>#${order.order_number}</strong> ${statusText}.</p>
        <p>Vous pouvez suivre l'état de vos commandes dans votre espace client.</p>
        <br>
        <p>L'équipe FiveNutrition</p>
      </div>
    `
  };

  try {
    await transporter.sendMail(mailOptions);
    console.log('Email de statut envoyé pour la commande', order.order_number);
  } catch (error) {
    console.error('Erreur lors de l\'envoi de l\'email de statut:', error);
  }
};

module.exports = {
  sendOrderConfirmationEmail,
  sendOrderStatusEmail
};
