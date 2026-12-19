// Shared by the extension page and the local tagging helper.
(() => {
  const topics = Object.freeze({
    technology: 'AI, programming, software, devices, cybersecurity and how technology works',
    design: 'Visual design, typography, user interfaces, interaction and user experience',
    marketing: 'Acquisition, SEO, copywriting, sales, pricing, distribution and growth',
    entrepreneurship: 'Founders, building products, bootstrapping, small teams and operations',
    companies: 'Corporate strategy, competition, management, platform dynamics and company histories',
    finance: 'Investing, personal finance, markets, economics and crypto as an asset',
    politics: 'Current affairs, elections, governance, policy and geopolitics',
    conspiracy: 'Alleged coverups or secret coordination as the main framing, not merely mentioned',
    health: 'Medicine, physiology, nutrition, mental health, supplements and longevity',
    fitness: 'Exercise, coaching, sport performance, conditioning and biomechanics',
    mindset: 'Psychology, philosophy, self-improvement, motivation, discipline and habits',
    productivity: 'Workflows, time management, note-taking, study methods and organisation',
    spirituality: 'Religion, meditation traditions, occult and spiritual metaphysics',
    history: 'Past events, historical figures, archaeology and historical analysis',
    science: 'Research and explanations of natural phenomena, including physics, biology and space',
    culture: 'Arts, literature, music, architecture, criticism and cultural analysis',
    entertainment: 'Comedy, gaming, TV, celebrities, pop culture and general vlogs',
    travel: 'Destinations, routes, travel guides and itineraries',
    relationships: 'Dating, family dynamics, friendship, communication and interpersonal conflict',
    parenting: 'Pregnancy, childhood development, education and raising children'
  });
  if (typeof module !== 'undefined') module.exports = topics;
  else globalThis.LunaTopics = topics;
})();
