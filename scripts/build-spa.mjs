// Builds public/index.html from web/app.html (the app is written as a body fragment).
import fs from "node:fs";
const body = fs.readFileSync(new URL("../web/app.html", import.meta.url), "utf8");
const html = `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover">
<title>Réza — assistante IA de réservation pour les pros de la beauté</title>
<meta name="description" content="Réza répond à vos clientes 24h/24 sur Telegram (Instagram et WhatsApp très bientôt), donne les prix et les créneaux libres et prend les rendez-vous. Pour ongleries, coiffeurs, esthéticiennes et salons. 1 mois gratuit.">
<link rel="canonical" href="https://www.monreza.fr/">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Réza">
<meta property="og:url" content="https://www.monreza.fr/">
<meta property="og:title" content="Réza — assistante IA de réservation pour les pros de la beauté">
<meta property="og:description" content="Vos clientes écrivent, Réza répond et prend les rendez-vous, même pendant vos prestations. 3 semaines gratuites, sans carte.">
<meta property="og:image" content="https://www.monreza.fr/icon-512.png">
<meta name="twitter:card" content="summary">
<meta name="theme-color" content="#151015">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Reza">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<style>:root{padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}body{margin:0}img{max-width:100%}[hidden]{display:none!important}</style>
</head>
<body>
<noscript><h1>Réza — assistante IA de réservation pour les pros de la beauté</h1><p>Réza répond à vos clientes 24h/24 sur Telegram (Instagram et WhatsApp très bientôt), donne les prix et les créneaux libres et prend les rendez-vous. Pour ongleries, coiffeurs, esthéticiennes et salons de beauté en France. 1 mois gratuit, sans carte bancaire.</p><p><a href="/mentions-legales">Mentions légales</a> · <a href="/privacy?lang=fr">Confidentialité</a> · <a href="/terms?lang=fr">Conditions</a></p></noscript>
${body}
</body>
</html>
`;
fs.mkdirSync(new URL("../public/", import.meta.url), { recursive: true });
fs.writeFileSync(new URL("../public/index.html", import.meta.url), html);
console.log("public/index.html built");
