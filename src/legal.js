// Public legal pages: privacy policy, terms and data deletion instructions (required by Meta for Instagram).
// Served at /privacy, /terms and /data-deletion, in English, French, Russian and German (?lang=xx).
import { dataRegion } from "./db.js";
const CONTACT = () => process.env.CONTACT_EMAIL || "";
const OPERATOR = () => process.env.LEGAL_NAME || "Reza";
const UPDATED = "2026-12-07";
const SIRET = () => process.env.LEGAL_SIRET || "";
const ADDRESS = () => process.env.LEGAL_ADDRESS || "";
// Server locations come from the real settings (database host, HOSTING_REGION), never from a hard-coded claim.
const PLACES = {
  frankfurt: { en: "Frankfurt, Germany", fr: "Francfort, Allemagne", ru: "Франкфурт, Германия", de: "Frankfurt, Deutschland" },
  paris: { en: "Paris, France", fr: "Paris, France", ru: "Париж, Франция", de: "Paris, Frankreich" },
  ireland: { en: "Ireland", fr: "Irlande", ru: "Ирландия", de: "Irland" },
  stockholm: { en: "Stockholm, Sweden", fr: "Stockholm, Suède", ru: "Стокгольм, Швеция", de: "Stockholm, Schweden" },
  london: { en: "London, UK", fr: "Londres, Royaume-Uni", ru: "Лондон, Великобритания", de: "London, Vereinigtes Königreich" },
  oregon: { en: "USA (Oregon)", fr: "États-Unis (Oregon)", ru: "США (Орегон)", de: "USA (Oregon)" },
  ohio: { en: "USA (Ohio)", fr: "États-Unis (Ohio)", ru: "США (Огайо)", de: "USA (Ohio)" },
  virginia: { en: "USA (Virginia)", fr: "États-Unis (Virginie)", ru: "США (Вирджиния)", de: "USA (Virginia)" },
  singapore: { en: "Singapore", fr: "Singapour", ru: "Сингапур", de: "Singapur" },
};
const AWS_PLACE = { "eu-central-1": "frankfurt", "eu-west-3": "paris", "eu-west-1": "ireland", "eu-north-1": "stockholm", "eu-west-2": "london", "us-west-2": "oregon", "us-east-2": "ohio", "us-east-1": "virginia", "ap-southeast-1": "singapore" };
const SERVERS = { en: ", servers in ", fr: ", serveurs : ", ru: ", серверы: ", de: ", Server: " };
function placeText(lang) {
  const r = dataRegion(), at = (k) => (k && PLACES[k] ? SERVERS[lang] + PLACES[k][lang] : "");
  // a Render service without an explicit region runs in Oregon (Render's default)
  const appKey = Object.keys(PLACES).find((k) => (r.app || "oregon").includes(k));
  const inP = (k) => (k && PLACES[k] ? ` — ${PLACES[k][lang]}` : "");
  return { app: at(appKey), db: at(AWS_PLACE[r.db]), app_at: inP(appKey), db_at: inP(AWS_PLACE[r.db]) };
}

const T = {
  en: {
    mentions: { title: "Legal notice", sections: [["Publisher", "{op}{siret}{addr}"], ["Publication director", "{opname}"], ["Hosting", "Render Services, Inc., San Francisco, USA (render.com){app}. Database: Neon, Inc. (neon.tech){db}."], ["Personal data", "See the privacy policy."]], siret: "Registration number (SIRET)", addr: "Address" },
    nav: { privacy: "Privacy policy", terms: "Terms of use", deletion: "Data deletion", mentions: "Legal notice" },
    updated: "Last updated",
    contact: (m) => (m ? `Contact: <a href="mailto:${m}">${m}</a>` : "Contact: through the support form in your Reza account (Profile)."),
    privacy: {
      title: "Privacy policy",
      intro: (op) => `Reza is an AI receptionist for small businesses (beauty professionals, tradespeople, concierge and rental services). It answers clients in the messaging channels a business connects, books appointments and notifies the business owner. This policy explains what data ${op} processes and why.`,
      sections: [
        ["Data we process", [
          "Business owner accounts: name, e-mail address, a salted hash of the password, business details entered in the dashboard (services, prices, hours, address, policies).",
          "Next-visit reminders (only when the business turns them on): in the EU, the UK and Switzerland Reza writes them only to the business's past clients about the same service, and every message offers STOP; elsewhere Reza asks the client once after a booking and writes only to clients who replied yes; the date and words of that yes are kept. Replying STOP ends them at once and is remembered.", "Client messages: the text of messages clients send to a connected business through Telegram, Instagram Direct or the Reza booking page, the client's display name or username, and the replies sent by Reza or by the owner.",
          "Bookings and requests created from those conversations (name, service, date, time, details, phone number if the client gives one).",
          "Instagram: when an owner connects an Instagram professional account, we store its account ID, username and an access token (encrypted at rest). We only receive Direct messages of that account. We never receive or store the Instagram password.",
          "Technical logs needed to run and secure the service (kept for a short time).",
          "Anonymous visit statistics: which page type was opened, the country derived from the browser time zone and the referring site, counted per day. No cookies, no IP address, no profile.",
        ]],
        ["Why we process it", [
          "To provide the service the business owner subscribed to: answering clients, booking, reminders and notifications (performance of a contract).",
          "To keep the service secure and prevent abuse (legitimate interest).",
          "We do not sell personal data, do not use it for advertising and do not use client messages to train AI models.",
        ]],
        ["Service providers", [
          "Render Services, Inc. (USA): application servers{app_at}.",
          "Neon, Inc. (USA): database{db_at}.",
          "Anthropic PBC (USA): writes the AI replies. Messages are sent to it only to produce a reply and are not used to train models.",
          "Telegram and Meta Platforms (Instagram): receive and send messages in the channels the owner connected.",
          "Stripe (Ireland): subscription payments of business owners. Reza never sees card numbers.",
          "Brevo (France): transactional e-mails such as password reset.",
          "Where a provider is outside the EU, transfers rely on the European Commission's standard contractual clauses.",
        ]],
        ["Who is responsible (GDPR roles)", [
          "For business owner accounts, {op} is the data controller.",
          "For the conversations and bookings of a business's clients, the business owner is the controller and {op} is its processor (GDPR art. 28). We process this data only to run the service for that owner, keep it confidential, use only the providers listed above, help the owner answer requests from clients and delete it when the account is deleted. This section and the terms of use form the data processing agreement (DPA) between the owner and {op}.",
        ]],
        ["AI transparency", [
          "In the first AI reply of every conversation, clients are told that they are talking to the business's AI assistant and that the owner sees the conversation and can step in at any time.",
          "The AI does not make decisions with legal effects on clients. Anything it is unsure about is handed to the owner.",
        ]],
        ["Retention", [
          "Data is kept while the business account exists. Each conversation keeps at most its last 200 messages.",
          "When an owner deletes the account, the business, its conversations, bookings and connected channel tokens are deleted immediately.",
          "Disconnecting Instagram deletes the stored Instagram token at once.",
        ]],
        ["Your rights", [
          "Under the GDPR you can ask for access, correction, deletion, portability or restriction of your data and object to its processing.",
          "Clients of a business can ask that business, or us, to delete their conversation.",
          "You can also complain to your data protection authority (in France: the CNIL, www.cnil.fr).",
        ]],
      ],
    },
    terms: {
      title: "Terms of use",
      sections: [
        ["The service", ["Reza provides an AI assistant that answers clients and manages bookings on behalf of a business. The business owner configures it and remains responsible for the information it gives (prices, hours, policies)."]],
        ["Owner responsibilities", ["Connect only accounts you own or are authorised to manage.", "Do not use Reza for spam, unlawful content or to message people who did not contact you.", "Check important answers: an AI can make mistakes. Reza hands a conversation to you whenever it is unsure, and stops in a chat as soon as you reply yourself."]],
        ["Availability", ["We do our best to keep Reza available but do not guarantee uninterrupted service. Third-party channels (Telegram, Instagram) have their own rules and limits."]],
        ["AI assistant", ["Reza tells every client in its first reply that they are talking to an AI assistant. Do not remove or hide this notice."]],
        ["Data processing (DPA)", ["You instruct {op} to process your clients' data on your behalf, only to provide the service, as described in the privacy policy (“Who is responsible”). That section is our data processing agreement."]],
        ["Subscription and payment", ["Free trial: 3 weeks (4 for a master invited by a salon), no card required. Nothing is charged automatically when the trial ends.", "Price depends on the team size and the country of the business: Solo (1 person), Studio (2 to 5), Salon (up to 15). The current price is shown in Profile before you pay, in euros. VAT not applicable (art. 293 B of the French tax code).", "The subscription is paid monthly by card through Stripe and renews automatically every month until you cancel.", "Cancel at any time in Profile → “Manage subscription” (Stripe portal), with no fee. Réza keeps working until the end of the month already paid; no further payment is taken.", "Payments are not refunded when you simply stop using Réza: the paid month stays available until its end, even if you cancel earlier. A double or erroneous charge is returned in full, and if we could not provide the paid service for a significant time, write to us for a refund or compensation. Mandatory rights under applicable law remain unaffected.", "After the trial or the paid month ends without payment, Réza stops answering your clients after a 3-day grace period. Your data (clients, bookings, settings) is kept and everything works again as soon as you subscribe. You can delete it at any time.", "We announce any price change at least 30 days in advance by e-mail; it applies from the next month, and you can cancel before then.", "Invitations: free time is credited only for real use — when Réza has answered the first real client of the colleague you invited, and when that colleague pays. Invitations of yourself, of a second account of yours or of accounts without real activity are not counted, and bonuses obtained this way can be withdrawn. Free months are added one after another. The 30% discount and free Réza (5 and 10 colleagues) last only while that number of invited colleagues keeps a paid subscription; the level is recalculated when one leaves. Bonuses have no cash value. Launch offer until 28 February 2027: a month instead of 3 weeks for you, and a month for the colleague."]],
        ["Ending", ["You can disconnect any channel or delete your account at any time from the dashboard. We may suspend accounts that break these terms."]],
      ],
    },
    deletion: {
      title: "How to delete your data",
      sections: [
        ["Business owners", ["Open Reza → Profile → “Delete account” and confirm with your password. Your business, conversations, bookings and channel connections are deleted immediately and permanently.", "To stop only Instagram: Reza → Integrations → Instagram → “Disconnect”. The stored token is deleted at once. You can also remove Reza in Instagram → Settings → Website permissions → Apps and websites."]],
        ["Clients who wrote to a business", ["Ask the business directly, or write to us (contact below) with the business name and your username. We delete the conversation within 30 days and confirm by reply."]],
      ],
    },
  },
  fr: {
    mentions: { title: "Mentions légales", sections: [["Éditeur", "{op}{siret}{addr}"], ["Directeur de la publication", "{opname}"], ["Hébergement", "Render Services, Inc., San Francisco, États-Unis (render.com){app}. Base de données : Neon, Inc. (neon.tech){db}."], ["Données personnelles", "Voir la politique de confidentialité."]], siret: "SIRET", addr: "Adresse" },
    nav: { privacy: "Confidentialité", terms: "Conditions d'utilisation", deletion: "Suppression des données", mentions: "Mentions légales" },
    updated: "Dernière mise à jour",
    contact: (m) => (m ? `Contact : <a href="mailto:${m}">${m}</a>` : "Contact : via le formulaire d'aide de votre espace Reza (Profil)."),
    privacy: {
      title: "Politique de confidentialité",
      intro: (op) => `Reza est une assistante IA pour les petites entreprises (beauté, artisans, conciergerie, location). Elle répond aux clients sur les canaux connectés par l'entreprise, prend les rendez-vous et prévient le professionnel. Cette politique explique quelles données ${op} traite et pourquoi.`,
      sections: [
        ["Données traitées", [
          "Comptes professionnels : nom, adresse e-mail, empreinte salée du mot de passe, informations saisies dans l'espace (prestations, prix, horaires, adresse, conditions).",
          "Rappels pour revenir (seulement si le professionnel les active) : dans l'UE, au Royaume-Uni et en Suisse, Reza ne les envoie qu'aux anciennes clientes du professionnel, pour la même prestation, chaque message proposant STOP ; ailleurs, Reza le demande une fois après la réservation et n'écrit qu'à celles qui ont répondu oui ; la date et les mots de ce oui sont conservés. Répondre STOP les arrête aussitôt, et c'est mémorisé.", "Messages des clients : le texte envoyé à l'entreprise via Telegram, Instagram Direct ou la page de réservation Reza, le nom affiché ou le pseudo du client, et les réponses envoyées par Reza ou par le professionnel.",
          "Rendez-vous et demandes issus de ces conversations (nom, prestation, date, heure, détails, téléphone si le client le donne).",
          "Instagram : quand un professionnel connecte un compte Instagram professionnel, nous conservons son identifiant, son nom d'utilisateur et un jeton d'accès (chiffré). Nous recevons uniquement les messages Direct de ce compte. Nous ne recevons ni ne conservons jamais le mot de passe Instagram.",
          "Journaux techniques nécessaires au fonctionnement et à la sécurité (conservés peu de temps).",
          "Statistiques de visite anonymes : type de page ouverte, pays déduit du fuseau horaire du navigateur et site d'origine, comptés par jour. Sans cookie, sans adresse IP, sans profil.",
        ]],
        ["Finalités", [
          "Fournir le service souscrit par le professionnel : réponses aux clients, réservations, rappels et notifications (exécution du contrat).",
          "Assurer la sécurité et prévenir les abus (intérêt légitime).",
          "Nous ne vendons pas les données, ne les utilisons pas pour la publicité et n'utilisons pas les messages des clients pour entraîner des modèles d'IA.",
        ]],
        ["Prestataires", [
          "Render Services, Inc. (États-Unis) : serveurs de l'application{app_at}.",
          "Neon, Inc. (États-Unis) : base de données{db_at}.",
          "Anthropic PBC (États-Unis) : rédige les réponses de l'IA. Les messages lui sont transmis uniquement pour répondre et ne servent pas à entraîner des modèles.",
          "Telegram et Meta Platforms (Instagram) : réception et envoi des messages sur les canaux connectés par le professionnel.",
          "Stripe (Irlande) : paiement des abonnements des professionnels. Reza ne voit jamais les numéros de carte.",
          "Brevo (France) : e-mails transactionnels, par exemple la réinitialisation du mot de passe.",
          "Lorsqu'un prestataire est hors de l'UE, les transferts reposent sur les clauses contractuelles types de la Commission européenne.",
        ]],
        ["Qui est responsable (rôles RGPD)", [
          "Pour les comptes des professionnels, {op} est responsable de traitement.",
          "Pour les conversations et réservations des clients d'un professionnel, le professionnel est responsable de traitement et {op} est son sous-traitant (art. 28 RGPD). Nous traitons ces données uniquement pour fournir le service à ce professionnel, en garantissons la confidentialité, n'utilisons que les prestataires listés ci-dessus, l'aidons à répondre aux demandes de ses clients et les supprimons à la suppression du compte. Cette section et les conditions d'utilisation constituent l'accord de sous-traitance (DPA) entre le professionnel et {op}.",
        ]],
        ["Transparence de l'IA", [
          "Dès la première réponse de l'IA dans chaque conversation, le client est informé qu'il échange avec l'assistant IA du professionnel, et que celui-ci voit la conversation et peut intervenir à tout moment.",
          "L'IA ne prend aucune décision produisant des effets juridiques pour les clients. En cas de doute, elle passe la main au professionnel.",
        ]],
        ["Durée de conservation", [
          "Les données sont conservées tant que le compte existe. Chaque conversation garde au plus ses 200 derniers messages.",
          "La suppression du compte efface immédiatement l'entreprise, ses conversations, rendez-vous et jetons des canaux connectés.",
          "La déconnexion d'Instagram supprime immédiatement le jeton Instagram.",
        ]],
        ["Vos droits", [
          "Conformément au RGPD, vous pouvez demander l'accès, la rectification, l'effacement, la portabilité ou la limitation de vos données et vous opposer à leur traitement.",
          "Les clients d'une entreprise peuvent demander à celle-ci, ou à nous, de supprimer leur conversation.",
          "Vous pouvez aussi saisir la CNIL (www.cnil.fr).",
        ]],
      ],
    },
    terms: {
      title: "Conditions d'utilisation",
      sections: [
        ["Le service", ["Reza fournit une assistante IA qui répond aux clients et gère les rendez-vous pour le compte d'une entreprise. Le professionnel la configure et reste responsable des informations données (prix, horaires, conditions)."]],
        ["Engagements du professionnel", ["Ne connectez que des comptes qui vous appartiennent ou que vous êtes autorisé à gérer.", "N'utilisez pas Reza pour du spam, des contenus illicites ou pour écrire à des personnes qui ne vous ont pas contacté.", "Vérifiez les réponses importantes : une IA peut se tromper. Reza vous passe la main en cas de doute et se met en pause dès que vous répondez vous-même."]],
        ["Disponibilité", ["Nous faisons notre possible pour que Reza reste disponible, sans garantir un service ininterrompu. Les canaux tiers (Telegram, Instagram) ont leurs propres règles et limites."]],
        ["Assistant IA", ["Reza indique à chaque client, dès sa première réponse, qu'il échange avec un assistant IA. Ne supprimez pas et ne masquez pas cette mention."]],
        ["Sous-traitance (DPA)", ["Vous chargez {op} de traiter les données de vos clients pour votre compte, uniquement pour fournir le service, comme décrit dans la politique de confidentialité (« Qui est responsable »). Cette section constitue notre accord de sous-traitance."]],
        ["Abonnement et paiement", ["Essai gratuit : 3 semaines (4 pour un professionnel invité par un salon), sans carte bancaire. Rien n'est prélevé automatiquement à la fin de l'essai.", "Le prix dépend de la taille de l'équipe et du pays de l'entreprise : Solo (1 personne), Studio (2 à 5), Salon (jusqu'à 15). Le prix en vigueur est affiché dans Profil avant le paiement, en euros. TVA non applicable, art. 293 B du CGI.", "L'abonnement est payé mensuellement par carte via Stripe et se renouvelle automatiquement chaque mois jusqu'à résiliation.", "Résiliation à tout moment dans Profil → « Gérer l’abonnement » (portail Stripe), sans frais. Réza fonctionne jusqu'à la fin du mois déjà payé ; aucun nouveau prélèvement n'a lieu.", "Un mois payé n'est pas remboursé si vous cessez simplement d'utiliser Réza : il reste disponible jusqu'à son terme, même en cas de résiliation anticipée. Un prélèvement en double ou erroné est restitué intégralement, et si nous n'avons pas pu fournir le service payé pendant une durée significative, écrivez-nous pour un remboursement ou un geste commercial. Les droits impératifs prévus par la loi applicable restent réservés.", "À la fin de l'essai ou du mois payé sans paiement, Réza cesse de répondre à vos clients après un délai de grâce de 3 jours. Vos données (clients, rendez-vous, réglages) sont conservées et tout refonctionne dès l'abonnement. Vous pouvez les supprimer à tout moment.", "Toute modification de prix est annoncée par e-mail au moins 30 jours à l'avance ; elle s'applique au mois suivant et vous pouvez résilier avant.", "Parrainage : le temps offert n'est crédité que pour un usage réel — quand Réza a répondu à la première vraie cliente de la collègue invitée, et quand elle paie. Les invitations de vous-même, d'un second compte ou de comptes sans activité réelle ne comptent pas, et les bonus ainsi obtenus peuvent être retirés. Les mois offerts s'ajoutent les uns aux autres. La remise de 30 % et Réza gratuite (5 et 10 collègues) durent tant que ce nombre de collègues invitées garde un abonnement payant ; le niveau est recalculé si l'une part. Les bonus n'ont pas de valeur monétaire. Offre de lancement jusqu'au 28 février 2027 : un mois au lieu de 3 semaines pour vous, et un mois pour la collègue."]],
        ["Fin du service", ["Vous pouvez déconnecter un canal ou supprimer votre compte à tout moment depuis votre espace. Nous pouvons suspendre un compte qui enfreint ces conditions."]],
      ],
    },
    deletion: {
      title: "Supprimer vos données",
      sections: [
        ["Professionnels", ["Ouvrez Reza → Profil → « Supprimer le compte » et confirmez avec votre mot de passe. L'entreprise, les conversations, les rendez-vous et les connexions aux canaux sont supprimés immédiatement et définitivement.", "Pour arrêter seulement Instagram : Reza → Intégrations → Instagram → « Déconnecter ». Le jeton est supprimé aussitôt. Vous pouvez aussi retirer Reza dans Instagram → Paramètres → Autorisations des sites web → Applis et sites web."]],
        ["Clients ayant écrit à une entreprise", ["Demandez-le directement à l'entreprise, ou écrivez-nous (contact ci-dessous) avec le nom de l'entreprise et votre pseudo. Nous supprimons la conversation sous 30 jours et vous le confirmons."]],
      ],
    },
  },
  ru: {
    mentions: { title: "Правовая информация", sections: [["Владелец сайта", "{op}{siret}{addr}"], ["Ответственный за публикацию", "{opname}"], ["Хостинг", "Render Services, Inc., Сан-Франциско, США (render.com){app}. База данных: Neon, Inc. (neon.tech){db}."], ["Персональные данные", "См. политику конфиденциальности."]], siret: "SIRET", addr: "Адрес" },
    nav: { privacy: "Конфиденциальность", terms: "Условия использования", deletion: "Удаление данных", mentions: "Правовая информация" },
    updated: "Обновлено",
    contact: (m) => (m ? `Связь: <a href="mailto:${m}">${m}</a>` : "Связь: через форму поддержки в кабинете Reza (Профиль)."),
    privacy: {
      title: "Политика конфиденциальности",
      intro: (op) => `Reza — ИИ-администратор для малого бизнеса (мастера красоты, ремонт, консьерж-услуги, аренда). Reza отвечает клиентам в каналах, которые подключил бизнес, записывает их и уведомляет владельца. Здесь описано, какие данные обрабатывает ${op} и зачем.`,
      sections: [
        ["Какие данные мы обрабатываем", [
          "Аккаунты владельцев: имя, e-mail, хеш пароля с солью, данные бизнеса из кабинета (услуги, цены, часы работы, адрес, правила).",
          "Напоминания о повторном визите (только если бизнес их включил): в ЕС, Великобритании и Швейцарии Reza пишет только прежним клиентам бизнеса и о той же услуге, в каждом сообщении можно ответить СТОП; в других странах Reza один раз спрашивает клиента после записи и пишет только тем, кто ответил согласием; дата и текст согласия сохраняются. Ответ СТОП сразу прекращает напоминания и запоминается.", "Сообщения клиентов: текст сообщений, которые клиенты пишут бизнесу в Telegram, Instagram Direct или на странице записи Reza, имя или ник клиента, а также ответы Reza и владельца.",
          "Записи и заявки из этих переписок (имя, услуга, дата, время, детали, телефон, если клиент его указал).",
          "Instagram: при подключении профессионального аккаунта мы храним его ID, имя пользователя и токен доступа (в зашифрованном виде). Мы получаем только сообщения Direct этого аккаунта. Пароль от Instagram мы никогда не получаем и не храним.",
          "Технические журналы, нужные для работы и защиты сервиса (хранятся недолго).",
          "Анонимная статистика посещений: какой тип страницы открыт, страна по часовому поясу браузера и сайт, с которого пришёл посетитель, — счётчики по дням. Без cookie, без IP-адреса, без профиля.",
        ]],
        ["Зачем", [
          "Чтобы оказывать услугу, на которую подписан владелец: ответы клиентам, запись, напоминания и уведомления (исполнение договора).",
          "Чтобы защищать сервис от злоупотреблений (законный интерес).",
          "Мы не продаём данные, не используем их для рекламы и не обучаем на сообщениях клиентов модели ИИ.",
        ]],
        ["Подрядчики", [
          "Render Services, Inc. (США): серверы приложения{app_at}.",
          "Neon, Inc. (США): база данных{db_at}.",
          "Anthropic (генерирует ответы ИИ; сообщения передаются туда только чтобы составить ответ).",
          "Telegram и Meta (Instagram) — чтобы получать и отправлять сообщения в подключённых каналах.",
          "Stripe (Ирландия): оплата подписки мастерами. Reza никогда не видит номера карт.",
          "Brevo (Франция): служебные письма, например для сброса пароля.",
          "Если подрядчик находится вне ЕС, передача данных идёт по стандартным договорным условиям Еврокомиссии.",
        ]],
        ["Кто отвечает за данные (роли по GDPR)", [
          "За данные аккаунтов мастеров отвечает {op} (контролёр данных).",
          "За переписки и записи клиентов мастера отвечает сам мастер, а {op} обрабатывает их по его поручению (обработчик, ст. 28 GDPR). Мы используем эти данные только для работы сервиса этого мастера, храним их конфиденциально, передаём только перечисленным выше подрядчикам, помогаем мастеру отвечать на запросы клиентов и удаляем всё при удалении аккаунта. Этот раздел вместе с условиями использования — соглашение об обработке данных (DPA) между мастером и {op}.",
        ]],
        ["Прозрачность ИИ", [
          "В первом ответе ИИ в каждой переписке клиенту сообщается, что он общается с ИИ-ассистентом мастера, а мастер видит переписку и может подключиться в любой момент.",
          "ИИ не принимает решений с юридическими последствиями для клиентов. Всё, в чём он не уверен, он передаёт мастеру.",
        ]],
        ["Сроки хранения", [
          "Данные хранятся, пока существует аккаунт бизнеса. В каждой переписке хранятся не больше 200 последних сообщений.",
          "При удалении аккаунта бизнес, переписки, записи и токены каналов удаляются сразу.",
          "При отключении Instagram его токен удаляется сразу.",
        ]],
        ["Ваши права", [
          "По GDPR вы можете запросить доступ к своим данным, их исправление, удаление, перенос или ограничение обработки, а также возразить против обработки.",
          "Клиенты бизнеса могут попросить бизнес или нас удалить их переписку.",
          "Вы также можете обратиться в надзорный орган по защите данных (во Франции — CNIL, www.cnil.fr).",
        ]],
      ],
    },
    terms: {
      title: "Условия использования",
      sections: [
        ["Сервис", ["Reza — ИИ-помощник, который отвечает клиентам и ведёт запись от имени бизнеса. Владелец настраивает его и отвечает за информацию, которую он сообщает (цены, часы, правила)."]],
        ["Обязанности владельца", ["Подключайте только свои аккаунты или те, которыми вам разрешено управлять.", "Не используйте Reza для спама, незаконного контента и сообщений людям, которые вам не писали.", "Проверяйте важные ответы: ИИ может ошибаться. Reza передаёт вам чат, когда не уверена, и замолкает, как только вы отвечаете сами."]],
        ["Доступность", ["Мы стараемся, чтобы Reza работала без перебоев, но не гарантируем этого. У сторонних каналов (Telegram, Instagram) свои правила и ограничения."]],
        ["ИИ-ассистент", ["В первом ответе Reza сообщает каждому клиенту, что с ним общается ИИ-ассистент. Не удаляйте и не скрывайте это сообщение."]],
        ["Обработка данных (DPA)", ["Вы поручаете {op} обрабатывать данные ваших клиентов от вашего имени и только для работы сервиса, как описано в политике конфиденциальности (раздел «Кто отвечает за данные»). Этот раздел — наше соглашение об обработке данных."]],
        ["Подписка и оплата", ["Бесплатный период: 3 недели (4 — для мастера, приглашённого салоном), без карты. По окончании ничего не списывается автоматически.", "Цена зависит от размера команды и страны бизнеса: Solo (1 человек), Студия (2–5), Салон (до 15). Действующая цена показана в Профиле до оплаты, в евро. НДС не применяется (ст. 293 B Налогового кодекса Франции).", "Подписка оплачивается ежемесячно картой через Stripe и продлевается автоматически каждый месяц, пока вы её не отмените.", "Отменить можно в любой момент: Профиль → «Управлять подпиской» (портал Stripe), без комиссий. Réza работает до конца уже оплаченного месяца, новых списаний не будет.", "Если вы просто перестали пользоваться Réza, оплаченный месяц не возвращается: он доступен до конца, даже если вы отменили подписку раньше. Двойное или ошибочное списание возвращаем полностью; если мы существенное время не могли предоставлять оплаченный сервис — напишите нам, вернём деньги или компенсируем. Обязательные права по применимому закону сохраняются.", "Если пробный или оплаченный период закончился без оплаты, через 3 дня Réza перестаёт отвечать клиентам. Данные (клиенты, записи, настройки) сохраняются, и всё снова работает сразу после оплаты. Удалить их можно в любой момент.", "Об изменении цены предупреждаем по e-mail минимум за 30 дней; новая цена действует со следующего месяца, и вы можете отменить подписку до этого.", "Приглашения: бесплатное время начисляется только за реальное использование — когда Réza ответила первому настоящему клиенту приглашённой коллеги и когда коллега оплатила подписку. Приглашение самого себя, своего второго аккаунта или аккаунтов без реальной работы не засчитывается, такие бонусы могут быть отменены. Бесплатные месяцы суммируются. Скидка 30% и бесплатная Réza (5 и 10 коллег) действуют, пока столько приглашённых коллег сохраняют платную подписку; уровень пересчитывается, если кто-то уходит. Бонусы не обмениваются на деньги. Акция запуска до 28 февраля 2027: вам месяц вместо 3 недель, коллеге тоже месяц."]],
        ["Прекращение", ["Вы можете отключить любой канал или удалить аккаунт в любой момент в кабинете. Мы можем заблокировать аккаунт, нарушающий эти условия."]],
      ],
    },
    deletion: {
      title: "Как удалить свои данные",
      sections: [
        ["Владельцы бизнеса", ["Откройте Reza → Профиль → «Удалить аккаунт» и подтвердите паролем. Бизнес, переписки, записи и подключения каналов удаляются сразу и навсегда.", "Чтобы отключить только Instagram: Reza → Интеграции → Instagram → «Отключить». Токен удаляется сразу. Также можно убрать Reza в Instagram → Настройки → Разрешения сайтов → Приложения и сайты."]],
        ["Клиенты, писавшие бизнесу", ["Попросите об этом сам бизнес или напишите нам (контакт ниже), указав название бизнеса и ваш ник. Мы удалим переписку в течение 30 дней и подтвердим ответом."]],
      ],
    },
  },
  de: {
    mentions: { title: "Impressum", sections: [["Anbieter", "{op}{siret}{addr}"], ["Verantwortlich für den Inhalt", "{opname}"], ["Hosting", "Render Services, Inc., San Francisco, USA (render.com){app}. Datenbank: Neon, Inc. (neon.tech){db}."], ["Personenbezogene Daten", "Siehe Datenschutzerklärung."]], siret: "SIRET", addr: "Adresse" },
    nav: { privacy: "Datenschutz", terms: "Nutzungsbedingungen", deletion: "Datenlöschung", mentions: "Impressum" },
    updated: "Zuletzt aktualisiert",
    contact: (m) => (m ? `Kontakt: <a href="mailto:${m}">${m}</a>` : "Kontakt: über das Support-Formular in Ihrem Reza-Konto (Profil)."),
    privacy: {
      title: "Datenschutzerklärung",
      intro: (op) => `Reza ist eine KI-Rezeption für kleine Unternehmen (Beauty, Handwerk, Concierge, Vermietung). Reza antwortet Kunden in den verbundenen Kanälen, bucht Termine und benachrichtigt den Inhaber. Hier steht, welche Daten ${op} verarbeitet und warum.`,
      sections: [
        ["Welche Daten", [
          "Inhaberkonten: Name, E-Mail, gesalzener Passwort-Hash, im Profibereich eingegebene Angaben (Leistungen, Preise, Öffnungszeiten, Adresse, Regeln).",
          "Erinnerungen an den nächsten Termin (nur wenn das Unternehmen sie einschaltet): in der EU, im Vereinigten Königreich und in der Schweiz schreibt Reza nur bisherigen Kundinnen zur gleichen Leistung, jede Nachricht bietet STOP; anderswo fragt Reza einmal nach der Buchung und schreibt nur denen, die zugestimmt haben; Datum und Wortlaut der Zustimmung werden gespeichert. Die Antwort STOP beendet sie sofort und wird gespeichert.", "Kundennachrichten: der Text, den Kunden dem Unternehmen über Telegram, Instagram Direct oder die Reza-Buchungsseite schreiben, Anzeigename oder Benutzername sowie die Antworten von Reza oder dem Inhaber.",
          "Termine und Aufträge aus diesen Gesprächen (Name, Leistung, Datum, Uhrzeit, Details, Telefonnummer, falls angegeben).",
          "Instagram: Beim Verbinden eines professionellen Kontos speichern wir dessen ID, Benutzernamen und ein Zugriffstoken (verschlüsselt). Wir erhalten nur die Direct-Nachrichten dieses Kontos. Das Instagram-Passwort erhalten und speichern wir nie.",
          "Technische Protokolle für Betrieb und Sicherheit (kurz aufbewahrt).",
          "Anonyme Besuchsstatistik: Seitentyp, Land aus der Zeitzone des Browsers und verweisende Website, täglich gezählt. Keine Cookies, keine IP-Adresse, kein Profil.",
        ]],
        ["Zwecke", [
          "Erbringung des vom Inhaber abonnierten Dienstes: Kundenantworten, Buchungen, Erinnerungen, Benachrichtigungen (Vertragserfüllung).",
          "Sicherheit und Missbrauchsschutz (berechtigtes Interesse).",
          "Wir verkaufen keine Daten, nutzen sie nicht für Werbung und trainieren keine KI-Modelle mit Kundennachrichten.",
        ]],
        ["Dienstleister", [
          "Render Services, Inc. (USA): Anwendungsserver{app_at}.",
          "Neon, Inc. (USA): Datenbank{db_at}.",
          "Anthropic PBC (USA): schreibt die KI-Antworten. Nachrichten werden nur dafür übermittelt und nicht zum Training von Modellen verwendet.",
          "Telegram und Meta Platforms (Instagram): Empfang und Versand von Nachrichten in den vom Profi verbundenen Kanälen.",
          "Stripe (Irland): Abo-Zahlungen der Profis. Reza sieht nie Kartennummern.",
          "Brevo (Frankreich): transaktionale E-Mails, z. B. zum Zurücksetzen des Passworts.",
          "Bei Dienstleistern außerhalb der EU erfolgt die Übermittlung auf Grundlage der Standardvertragsklauseln der EU-Kommission.",
        ]],
        ["Wer verantwortlich ist (DSGVO-Rollen)", [
          "Für die Konten der Profis ist {op} Verantwortlicher.",
          "Für Chats und Buchungen der Kunden eines Profis ist der Profi Verantwortlicher und {op} sein Auftragsverarbeiter (Art. 28 DSGVO). Wir verarbeiten diese Daten nur, um den Dienst für diesen Profi zu erbringen, behandeln sie vertraulich, nutzen nur die oben genannten Dienstleister, unterstützen den Profi bei Anfragen seiner Kunden und löschen sie mit dem Konto. Dieser Abschnitt bildet zusammen mit den Nutzungsbedingungen den Auftragsverarbeitungsvertrag (AVV) zwischen dem Profi und {op}.",
        ]],
        ["KI-Transparenz", [
          "In der ersten KI-Antwort jedes Chats erfahren Kunden, dass sie mit dem KI-Assistenten des Profis schreiben und dass der Profi den Chat sieht und jederzeit übernehmen kann.",
          "Die KI trifft keine Entscheidungen mit rechtlicher Wirkung für Kunden. Ist sie unsicher, übergibt sie an den Profi.",
        ]],
        ["Speicherdauer", [
          "Daten bleiben gespeichert, solange das Konto besteht. Pro Gespräch werden höchstens die letzten 200 Nachrichten aufbewahrt.",
          "Beim Löschen des Kontos werden Unternehmen, Gespräche, Termine und Kanal-Tokens sofort gelöscht.",
          "Beim Trennen von Instagram wird das Token sofort gelöscht.",
        ]],
        ["Ihre Rechte", [
          "Nach der DSGVO können Sie Auskunft, Berichtigung, Löschung, Übertragbarkeit oder Einschränkung verlangen und der Verarbeitung widersprechen.",
          "Kunden eines Unternehmens können dieses oder uns bitten, ihr Gespräch zu löschen.",
          "Sie können sich auch bei einer Datenschutzaufsichtsbehörde beschweren.",
        ]],
      ],
    },
    terms: {
      title: "Nutzungsbedingungen",
      sections: [
        ["Der Dienst", ["Reza ist eine KI-Assistenz, die im Namen eines Unternehmens Kunden antwortet und Termine verwaltet. Der Inhaber richtet sie ein und bleibt für die Angaben verantwortlich (Preise, Zeiten, Regeln)."]],
        ["Pflichten des Inhabers", ["Verbinden Sie nur eigene oder von Ihnen verwaltete Konten.", "Nutzen Sie Reza nicht für Spam, rechtswidrige Inhalte oder Nachrichten an Personen, die Sie nicht kontaktiert haben.", "Prüfen Sie wichtige Antworten: Eine KI kann sich irren. Reza übergibt im Zweifel an Sie und pausiert, sobald Sie selbst antworten."]],
        ["Verfügbarkeit", ["Wir bemühen uns um einen stabilen Betrieb, garantieren ihn aber nicht. Drittkanäle (Telegram, Instagram) haben eigene Regeln und Grenzen."]],
        ["KI-Assistent", ["Reza teilt jedem Kunden in der ersten Antwort mit, dass er mit einem KI-Assistenten schreibt. Entfernen oder verbergen Sie diesen Hinweis nicht."]],
        ["Auftragsverarbeitung (AVV)", ["Sie beauftragen {op}, die Daten Ihrer Kunden in Ihrem Auftrag und nur für den Dienst zu verarbeiten, wie in der Datenschutzerklärung („Wer verantwortlich ist“) beschrieben. Dieser Abschnitt ist unser Auftragsverarbeitungsvertrag."]],
        ["Abonnement und Zahlung", ["Kostenlose Testphase: 3 Wochen (4 für eine vom Salon eingeladene Fachkraft), ohne Karte. Am Ende wird nichts automatisch abgebucht.", "Der Preis hängt von der Teamgröße und dem Land des Unternehmens ab: Solo (1 Person), Studio (2–5), Salon (bis 15). Der aktuelle Preis steht vor der Zahlung im Profil, in Euro. Keine MwSt. (Art. 293 B des französischen Steuergesetzbuchs).", "Das Abonnement wird monatlich per Karte über Stripe bezahlt und verlängert sich automatisch jeden Monat bis zur Kündigung.", "Kündigung jederzeit unter Profil → „Abo verwalten“ (Stripe-Portal), ohne Gebühren. Réza läuft bis zum Ende des bezahlten Monats; es erfolgt keine weitere Abbuchung.", "Wenn Sie Réza einfach nicht mehr nutzen, wird der bezahlte Monat nicht erstattet: er bleibt bis zu seinem Ende nutzbar, auch bei früherer Kündigung. Doppelte oder fehlerhafte Abbuchungen erstatten wir vollständig; konnten wir den bezahlten Dienst für längere Zeit nicht erbringen, schreiben Sie uns für eine Erstattung oder Entschädigung. Zwingende gesetzliche Rechte bleiben unberührt.", "Endet die Testphase oder der bezahlte Monat ohne Zahlung, antwortet Réza nach 3 Tagen Kulanz nicht mehr Ihren Kunden. Ihre Daten (Kunden, Termine, Einstellungen) bleiben erhalten und alles funktioniert sofort wieder nach dem Abschluss. Sie können sie jederzeit löschen.", "Preisänderungen kündigen wir mindestens 30 Tage vorher per E-Mail an; sie gelten ab dem Folgemonat, und Sie können vorher kündigen.", "Einladungen: Gratiszeit gibt es nur für echte Nutzung — wenn Réza der ersten echten Kundin der eingeladenen Kollegin geantwortet hat und wenn sie bezahlt. Einladungen an sich selbst, an ein zweites eigenes Konto oder an Konten ohne echte Aktivität zählen nicht; so erhaltene Boni können entzogen werden. Gratismonate werden addiert. 30 % Rabatt und Réza gratis (5 und 10 Kolleginnen) gelten, solange so viele eingeladene Kolleginnen ein bezahltes Abo haben; die Stufe wird neu berechnet, wenn eine kündigt. Boni haben keinen Geldwert. Startaktion bis 28. Februar 2027: ein Monat statt 3 Wochen für Sie, und ein Monat für die Kollegin."]],
        ["Beendigung", ["Sie können jederzeit Kanäle trennen oder Ihr Konto im Profibereich löschen. Konten, die gegen diese Bedingungen verstoßen, können wir sperren."]],
      ],
    },
    deletion: {
      title: "So löschen Sie Ihre Daten",
      sections: [
        ["Inhaber", ["Öffnen Sie Reza → Profil → „Konto löschen“ und bestätigen Sie mit Ihrem Passwort. Unternehmen, Gespräche, Termine und Kanalverbindungen werden sofort und endgültig gelöscht.", "Nur Instagram beenden: Reza → Integrationen → Instagram → „Trennen“. Das Token wird sofort gelöscht. Sie können Reza auch in Instagram → Einstellungen → Website-Berechtigungen → Apps und Websites entfernen."]],
        ["Kunden, die einem Unternehmen geschrieben haben", ["Wenden Sie sich an das Unternehmen oder an uns (Kontakt unten) mit dem Namen des Unternehmens und Ihrem Benutzernamen. Wir löschen das Gespräch innerhalb von 30 Tagen und bestätigen es."]],
      ],
    },
  },
};

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
export const LEGAL_LANGS = Object.keys(T);

export function pickLang(query, acceptLanguage) {
  if (T[query]) return query;
  for (const part of String(acceptLanguage || "").split(",")) { const l = part.trim().slice(0, 2).toLowerCase(); if (T[l]) return l; }
  return "en";
}

export function legalPage(kind, lang) {
  const L = T[lang] || T.en, path = { privacy: "/privacy", terms: "/terms", deletion: "/data-deletion", mentions: "/mentions-legales" };
  let doc = L[kind];
  if (kind === "mentions") { // fill the operator details
    const fill = (x) => x.replace("{op}", OPERATOR()).replace("{opname}", OPERATOR()).replace("{siret}", SIRET() ? ` · ${L.mentions.siret} ${SIRET()}` : "").replace("{addr}", ADDRESS() ? ` · ${L.mentions.addr}: ${ADDRESS()}` : "");
    doc = { ...doc, sections: doc.sections.map(([h, t]) => [h, [fill(t)]]) };
  }
  const where = placeText(lang), put = (x) => String(x).replace(/\{op\}/g, OPERATOR()).replace(/\{(app|db)(_at)?\}/g, (m, k, a) => where[k + (a || "")]);
  const body = (kind === "privacy" ? `<p class="lead">${esc(doc.intro(OPERATOR()))}</p>` : "") +
    doc.sections.map(([h, items]) => `<h2>${esc(put(h))}</h2>${items.length > 1 ? `<ul>${items.map((x) => `<li>${esc(put(x))}</li>`).join("")}</ul>` : `<p>${esc(put(items[0]))}</p>`}`).join("");
  const langs = LEGAL_LANGS.map((l) => `<a href="${path[kind]}?lang=${l}"${l === lang ? ' aria-current="true"' : ""}>${l.toUpperCase()}</a>`).join("");
  const nav = Object.entries(path).map(([k, p]) => `<a href="${p}?lang=${lang}"${k === kind ? ' aria-current="true"' : ""}>${esc(L.nav[k])}</a>`).join("");
  const contact = CONTACT() ? L.contact(esc(CONTACT())) : L.contact("");
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(doc.title)} · Reza</title><link rel="icon" href="/icon.svg">
<style>
:root{--ink:#151015;--muted:#6f676d;--pink:#F72585;--bg:#FFF9FC;--line:#f3dbe7}
@media (prefers-color-scheme:dark){:root{--ink:#f6eef2;--muted:#b5aab0;--bg:#151015;--line:#3a2c34}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.65 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:760px;margin:0 auto;padding:28px 16px 64px}
header{display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between;margin-bottom:28px}
.brand{font-weight:800;font-size:22px;color:var(--ink);text-decoration:none}.brand span{color:var(--pink)}
nav{display:flex;flex-wrap:wrap;gap:6px}nav a{color:var(--muted);text-decoration:none;font-size:14px;padding:4px 10px;border-radius:99px;border:1px solid var(--line)}
nav a[aria-current]{color:#fff;background:var(--pink);border-color:var(--pink)}
h1{font-size:32px;line-height:1.2;margin:0 0 6px}h2{font-size:19px;margin:30px 0 8px}.lead{font-size:17px}
.meta,footer{color:var(--muted);font-size:14px}ul{padding-left:20px}li{margin:6px 0}a{color:var(--pink)}
footer{margin-top:40px;padding-top:16px;border-top:1px solid var(--line)}
</style></head><body><main>
<header><a class="brand" href="/">R<span>e</span>za</a><nav>${langs}</nav></header>
<nav style="margin-bottom:22px">${nav}</nav>
<h1>${esc(doc.title)}</h1><p class="meta">${esc(L.updated)}: ${UPDATED} · ${esc(OPERATOR())}</p>
${body}
<footer>${contact}</footer>
</main></body></html>`;
}
