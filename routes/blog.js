const express = require('express');
const router = express.Router();

const articles = [
  {
    id: 1,
    title: 'Comment bien choisir sa Whey Protéine ?',
    slug: 'comment-choisir-whey-proteine',
    image: 'https://images.unsplash.com/photo-1593095948071-474c5cc2989d?auto=format&fit=crop&q=80&w=800',
    summary: 'Isolate, Concentrée ou Hydrolysée ? Découvrez quelle protéine est faite pour vos objectifs de prise de masse ou de sèche.',
    content: `<p>La protéine de lactosérum, plus connue sous le nom de Whey, est le complément alimentaire numéro 1 pour les sportifs. Mais face aux nombreux choix, il est facile de s'y perdre.</p>
    <h3>1. La Whey Concentrée</h3>
    <p>C'est la forme la plus courante et la plus économique. Elle contient généralement entre 70% et 80% de protéines, avec un peu de glucides (lactose) et de lipides. Idéale pour les débutants.</p>
    <h3>2. La Whey Isolate (Isolat)</h3>
    <p>Filtrée plus finement, elle contient plus de 90% de protéines et quasiment aucun lactose ni lipides. C'est le choix parfait pour les périodes de sèche ou pour les personnes intolérantes au lactose.</p>
    <h3>3. La Whey Hydrolysée</h3>
    <p>C'est une whey pré-digérée pour une absorption ultra-rapide. Elle est plus chère et s'adresse souvent aux athlètes de haut niveau.</p>
    <p><strong>Notre conseil :</strong> Si vous n'avez pas de problème de digestion, une bonne whey concentrée suffit amplement pour débuter !</p>`,
    date: '2023-10-15'
  },
  {
    id: 2,
    title: '5 erreurs à éviter en prise de masse',
    slug: '5-erreurs-prise-de-masse',
    image: 'https://images.unsplash.com/photo-1581009146145-b5ef050c2e1e?auto=format&fit=crop&q=80&w=800',
    summary: 'Prendre du muscle demande de la rigueur. Voici les erreurs les plus communes qui bloquent votre progression.',
    content: `<p>La prise de masse n'est pas une excuse pour manger n'importe quoi. Voici les pièges à éviter :</p>
    <ul>
      <li><strong>Erreur 1 : Le "Dirty Bulking"</strong> - Manger de la fast-food tous les jours vous fera prendre plus de gras que de muscle. Privilégiez un surplus calorique léger (+300 kcal) avec de bons aliments.</li>
      <li><strong>Erreur 2 : Négliger les protéines</strong> - Visez 1.6g à 2g de protéines par kilo de poids de corps.</li>
      <li><strong>Erreur 3 : Trop s'entraîner</strong> - Le muscle se construit pendant le repos. 4 à 5 séances intenses par semaine suffisent.</li>
      <li><strong>Erreur 4 : Oublier l'eau</strong> - L'hydratation est cruciale pour les performances et la récupération.</li>
      <li><strong>Erreur 5 : Ne pas dormir assez</strong> - C'est pendant le sommeil que l'hormone de croissance est sécrétée. Visez 7 à 8 heures par nuit.</li>
    </ul>`,
    date: '2023-11-02'
  }
];

// GET /blog
router.get('/blog', (req, res) => {
  res.render('pages/blog', {
    title: 'Blog & Conseils Nutrition - FiveNutrition',
    user: req.user,
    settings: req.settings,
    cartCount: 0,
    articles
  });
});

// GET /blog/:slug
router.get('/blog/:slug', (req, res) => {
  const article = articles.find(a => a.slug === req.params.slug);
  if (!article) return res.redirect('/blog');
  
  res.render('pages/article', {
    title: `${article.title} - FiveNutrition`,
    user: req.user,
    settings: req.settings,
    cartCount: 0,
    article
  });
});

module.exports = router;
