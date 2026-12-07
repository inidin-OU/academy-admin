/*
 * The ticket mails' texts in the platform's six languages (de en fr es it et), moved from the portal's
 * mail/templates.ts and its tickets module's NEWS with the ticket system (the console's ADR 0004).
 * Generated once from the portal's copy; the console keeps them from now on.
 */
import type { TicketStatus } from "./ticket-types.js";

export type Lang = "de" | "en" | "fr" | "es" | "it" | "et";
export interface Vars {
  name: string;
  organisation: string;
  topic: string;
  inviter?: string;
  when?: string;
}
interface Copy {
  subject: (v: Vars) => string;
  intro: (v: Vars) => string;
  button: string;
  expiry: string;
  ignore: string;
}
export interface LangTexts {
  hello: (n: string) => string;
  fallback: string;
  replyByMail: string;
  ticket_new: Copy;
  ticket_reply: Copy;
  ticket_update: Copy;
}

export const TEXTS: Record<Lang, LangTexts> = {
  en: {
    hello: (n) => `Hello ${n},`,
    fallback: "If the button doesn't work, copy this link into your browser:",
    replyByMail: "Reply to this email to answer on the ticket; write above the quoted text.",
    ticket_new: {
      subject: (v) => `New support ticket: ${v.topic ?? ""}`,
      intro: (v) =>
        `${v.inviter ?? "Someone"} opened a support ticket at ${v.organisation}: “${v.topic ?? ""}”. Open it to answer or to take it on.`,
      button: "Open the ticket",
      expiry: "You get this email because you handle support tickets.",
      ignore: "Replies to this email don't reach the ticket; answer on the ticket's page.",
    },
    ticket_reply: {
      subject: (v) => `New answer on ticket ${v.topic ?? ""}`,
      intro: (v) => `${v.inviter ?? "The person who opened it"} answered on the support ticket “${v.topic ?? ""}”.`,
      button: "Open the ticket",
      expiry: "You get this email because you handle this ticket.",
      ignore: "Replies to this email don't reach the ticket; answer on the ticket's page.",
    },
    ticket_update: {
      subject: (v) => `Your support ticket ${v.topic ?? ""}`,
      intro: (v) => `There is news on your support ticket “${v.topic ?? ""}” at ${v.organisation}: ${v.when ?? ""}`,
      button: "Open your ticket",
      expiry: "You get this email because you opened this ticket.",
      ignore: "Replies to this email don't reach the ticket; answer on the ticket's page.",
    },
  },
  de: {
    hello: (n) => `Hallo ${n},`,
    fallback: "Falls die Schaltfläche nicht funktioniert, kopieren Sie diesen Link in Ihren Browser:",
    replyByMail:
      "Antworten Sie einfach auf diese E-Mail, um im Ticket zu antworten; schreiben Sie über den zitierten Text.",
    ticket_new: {
      subject: (v) => `Neues Support-Ticket: ${v.topic ?? ""}`,
      intro: (v) =>
        `${v.inviter ?? "Jemand"} hat bei ${v.organisation} ein Support-Ticket eröffnet: „${v.topic ?? ""}“. Öffnen Sie es, um zu antworten oder es zu übernehmen.`,
      button: "Ticket öffnen",
      expiry: "Sie bekommen diese E-Mail, weil Sie Support-Tickets bearbeiten.",
      ignore: "Antworten auf diese E-Mail erreichen das Ticket nicht; antworten Sie auf der Seite des Tickets.",
    },
    ticket_reply: {
      subject: (v) => `Neue Antwort im Ticket ${v.topic ?? ""}`,
      intro: (v) =>
        `${v.inviter ?? "Die Person, die es eröffnet hat,"} hat im Support-Ticket „${v.topic ?? ""}“ geantwortet.`,
      button: "Ticket öffnen",
      expiry: "Sie bekommen diese E-Mail, weil Sie dieses Ticket bearbeiten.",
      ignore: "Antworten auf diese E-Mail erreichen das Ticket nicht; antworten Sie auf der Seite des Tickets.",
    },
    ticket_update: {
      subject: (v) => `Ihr Support-Ticket ${v.topic ?? ""}`,
      intro: (v) => `Es gibt Neues zu Ihrem Support-Ticket „${v.topic ?? ""}“ bei ${v.organisation}: ${v.when ?? ""}`,
      button: "Ticket öffnen",
      expiry: "Sie bekommen diese E-Mail, weil Sie dieses Ticket eröffnet haben.",
      ignore: "Antworten auf diese E-Mail erreichen das Ticket nicht; antworten Sie auf der Seite des Tickets.",
    },
  },
  fr: {
    hello: (n) => `Bonjour ${n},`,
    fallback: "Si le bouton ne fonctionne pas, copiez ce lien dans votre navigateur :",
    replyByMail: "Répondez à cet e-mail pour répondre dans le ticket ; écrivez au-dessus du texte cité.",
    ticket_new: {
      subject: (v) => `Nouveau ticket de support : ${v.topic ?? ""}`,
      intro: (v) =>
        `${v.inviter ?? "Quelqu’un"} a ouvert un ticket de support chez ${v.organisation} : « ${v.topic ?? ""} ». Ouvrez-le pour répondre ou le prendre en charge.`,
      button: "Ouvrir le ticket",
      expiry: "Vous recevez cet e-mail parce que vous traitez les tickets de support.",
      ignore: "Les réponses à cet e-mail n’atteignent pas le ticket ; répondez sur la page du ticket.",
    },
    ticket_reply: {
      subject: (v) => `Nouvelle réponse au ticket ${v.topic ?? ""}`,
      intro: (v) => `${v.inviter ?? "La personne qui l’a ouvert"} a répondu au ticket de support « ${v.topic ?? ""} ».`,
      button: "Ouvrir le ticket",
      expiry: "Vous recevez cet e-mail parce que vous traitez ce ticket.",
      ignore: "Les réponses à cet e-mail n’atteignent pas le ticket ; répondez sur la page du ticket.",
    },
    ticket_update: {
      subject: (v) => `Votre ticket de support ${v.topic ?? ""}`,
      intro: (v) =>
        `Du nouveau sur votre ticket de support « ${v.topic ?? ""} » chez ${v.organisation} : ${v.when ?? ""}`,
      button: "Ouvrir votre ticket",
      expiry: "Vous recevez cet e-mail parce que vous avez ouvert ce ticket.",
      ignore: "Les réponses à cet e-mail n’atteignent pas le ticket ; répondez sur la page du ticket.",
    },
  },
  es: {
    hello: (n) => `Hola, ${n}:`,
    fallback: "Si el botón no funciona, copie este enlace en su navegador:",
    replyByMail: "Responda a este correo para contestar en el ticket; escriba encima del texto citado.",
    ticket_new: {
      subject: (v) => `Nuevo ticket de soporte: ${v.topic ?? ""}`,
      intro: (v) =>
        `${v.inviter ?? "Alguien"} ha abierto un ticket de soporte en ${v.organisation}: «${v.topic ?? ""}». Ábralo para responder o encargarse de él.`,
      button: "Abrir el ticket",
      expiry: "Recibe este correo porque gestiona tickets de soporte.",
      ignore: "Las respuestas a este correo no llegan al ticket; responda en la página del ticket.",
    },
    ticket_reply: {
      subject: (v) => `Nueva respuesta en el ticket ${v.topic ?? ""}`,
      intro: (v) =>
        `${v.inviter ?? "La persona que lo abrió"} ha respondido en el ticket de soporte «${v.topic ?? ""}».`,
      button: "Abrir el ticket",
      expiry: "Recibe este correo porque gestiona este ticket.",
      ignore: "Las respuestas a este correo no llegan al ticket; responda en la página del ticket.",
    },
    ticket_update: {
      subject: (v) => `Su ticket de soporte ${v.topic ?? ""}`,
      intro: (v) => `Hay novedades en su ticket de soporte «${v.topic ?? ""}» en ${v.organisation}: ${v.when ?? ""}`,
      button: "Abrir su ticket",
      expiry: "Recibe este correo porque abrió este ticket.",
      ignore: "Las respuestas a este correo no llegan al ticket; responda en la página del ticket.",
    },
  },
  it: {
    hello: (n) => `Buongiorno ${n},`,
    fallback: "Se il pulsante non funziona, copi questo link nel browser:",
    replyByMail: "Risponda a questa email per rispondere nel ticket; scriva sopra il testo citato.",
    ticket_new: {
      subject: (v) => `Nuovo ticket di supporto: ${v.topic ?? ""}`,
      intro: (v) =>
        `${v.inviter ?? "Qualcuno"} ha aperto un ticket di supporto presso ${v.organisation}: «${v.topic ?? ""}». Lo apra per rispondere o prenderlo in carico.`,
      button: "Apri il ticket",
      expiry: "Riceve questa email perché gestisce i ticket di supporto.",
      ignore: "Le risposte a questa email non arrivano al ticket; risponda sulla pagina del ticket.",
    },
    ticket_reply: {
      subject: (v) => `Nuova risposta nel ticket ${v.topic ?? ""}`,
      intro: (v) =>
        `${v.inviter ?? "La persona che l’ha aperto"} ha risposto nel ticket di supporto «${v.topic ?? ""}».`,
      button: "Apri il ticket",
      expiry: "Riceve questa email perché gestisce questo ticket.",
      ignore: "Le risposte a questa email non arrivano al ticket; risponda sulla pagina del ticket.",
    },
    ticket_update: {
      subject: (v) => `Il Suo ticket di supporto ${v.topic ?? ""}`,
      intro: (v) =>
        `Ci sono novità sul Suo ticket di supporto «${v.topic ?? ""}» presso ${v.organisation}: ${v.when ?? ""}`,
      button: "Apri il ticket",
      expiry: "Riceve questa email perché ha aperto questo ticket.",
      ignore: "Le risposte a questa email non arrivano al ticket; risponda sulla pagina del ticket.",
    },
  },
  et: {
    hello: (n) => `Tere, ${n}!`,
    fallback: "Kui nupp ei tööta, kopeerige see link oma brauserisse:",
    replyByMail: "Päringule vastamiseks vastake sellele e-kirjale; kirjutage tsiteeritud teksti kohale.",
    ticket_new: {
      subject: (v) => `Uus tugipäring: ${v.topic ?? ""}`,
      intro: (v) =>
        `${v.inviter ?? "Keegi"} esitas keskkonnas ${v.organisation} tugipäringu „${v.topic ?? ""}“. Avage see, et vastata või päringu käsitlemine enda peale võtta.`,
      button: "Ava päring",
      expiry: "Saate selle e-kirja, sest tegelete tugipäringutega.",
      ignore: "Vastused sellele e-kirjale päringuni ei jõua; vastake päringu lehel.",
    },
    ticket_reply: {
      subject: (v) => `Uus vastus päringule ${v.topic ?? ""}`,
      intro: (v) => `${v.inviter ?? "Päringu esitaja"} vastas tugipäringule „${v.topic ?? ""}“.`,
      button: "Ava päring",
      expiry: "Saate selle e-kirja, sest tegelete selle päringuga.",
      ignore: "Vastused sellele e-kirjale päringuni ei jõua; vastake päringu lehel.",
    },
    ticket_update: {
      subject: (v) => `Teie tugipäring ${v.topic ?? ""}`,
      intro: (v) =>
        `Teie tugipäringu „${v.topic ?? ""}“ kohta keskkonnas ${v.organisation} on uudiseid: ${v.when ?? ""}`,
      button: "Ava oma päring",
      expiry: "Saate selle e-kirja, sest esitasite selle päringu.",
      ignore: "Vastused sellele e-kirjale päringuni ei jõua; vastake päringu lehel.",
    },
  },
};

/** What changed, as the reporter's email says it. */
export const NEWS: Record<Lang, { reply: string; complaint: string; status: Record<TicketStatus, string> }> = {
  de: {
    reply: "Es gibt eine neue Antwort.",
    complaint:
      "Wir haben Ihre Beschwerde erhalten. Wir prüfen sie und antworten Ihnen binnen 14 Tagen mit unserer Entscheidung und ihren Gründen.",
    status: {
      new: "Es ist wieder neu.",
      open: "Es wird bearbeitet.",
      waiting: "Wir warten auf Ihre Rückmeldung.",
      resolved: "Es ist gelöst.",
      closed: "Es ist geschlossen.",
    },
  },
  en: {
    reply: "There is a new answer.",
    complaint:
      "We have received your complaint. We look into it and answer within 14 days with our decision and its reasons.",
    status: {
      new: "It is new again.",
      open: "Someone is working on it.",
      waiting: "We are waiting for your answer.",
      resolved: "It is resolved.",
      closed: "It is closed.",
    },
  },
  es: {
    reply: "Hay una nueva respuesta.",
    complaint:
      "Hemos recibido su reclamación. La examinamos y le respondemos en un plazo de 14 días con nuestra decisión y sus motivos.",
    status: {
      new: "Vuelve a estar nuevo.",
      open: "Alguien está trabajando en él.",
      waiting: "Esperamos su respuesta.",
      resolved: "Está resuelto.",
      closed: "Está cerrado.",
    },
  },
  fr: {
    reply: "Il y a une nouvelle réponse.",
    complaint:
      "Nous avons bien reçu votre réclamation. Nous l’examinons et vous répondons dans un délai de 14 jours avec notre décision et ses motifs.",
    status: {
      new: "Il est de nouveau nouveau.",
      open: "Quelqu’un s’en occupe.",
      waiting: "Nous attendons votre réponse.",
      resolved: "Il est résolu.",
      closed: "Il est fermé.",
    },
  },
  it: {
    reply: "C’è una nuova risposta.",
    complaint:
      "Abbiamo ricevuto il Suo reclamo. Lo esaminiamo e Le rispondiamo entro 14 giorni con la nostra decisione e le relative motivazioni.",
    status: {
      new: "È di nuovo nuovo.",
      open: "Qualcuno ci sta lavorando.",
      waiting: "Aspettiamo la Sua risposta.",
      resolved: "È risolto.",
      closed: "È chiuso.",
    },
  },
  et: {
    reply: "Saabus uus vastus.",
    complaint:
      "Oleme teie kaebuse kätte saanud. Vaatame selle läbi ja vastame 14 päeva jooksul oma otsuse ja selle põhjendusega.",
    status: {
      new: "Päring on taas uus.",
      open: "Päringuga tegeletakse.",
      waiting: "Ootame teie vastust.",
      resolved: "Päring on lahendatud.",
      closed: "Päring on suletud.",
    },
  },
};
