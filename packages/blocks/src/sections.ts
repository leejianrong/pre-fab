/**
 * Section presets (PRE-81): ready-made, multi-block groups an owner can drop
 * into a page in one click instead of assembling block by block.
 *
 * A preset is plain data — block types plus props — built only from existing
 * first-party blocks, so it inherits every template's theme tokens and adds no
 * raw colour or size of its own (ADR-0002). Ids are not stored here: they are
 * minted as ULIDs at insertion time, so two inserts of one preset never share
 * an id and nothing is addressed positionally.
 *
 * Copy is deliberately generic placeholder text for the owner to replace.
 */

export interface SectionBlock {
  type: string;
  props: Record<string, unknown>;
}

export type SectionCategory = "intro" | "features" | "social-proof" | "conversion" | "support";

export interface SectionPreset {
  id: string;
  name: string;
  description: string;
  category: SectionCategory;
  blocks: SectionBlock[];
}

export const SECTION_PRESETS: SectionPreset[] = [
  {
    id: "hero-cta",
    name: "Hero with call to action",
    description: "A bold headline, one supporting sentence and a button. Opens a page.",
    category: "intro",
    blocks: [
      {
        type: "hero",
        props: {
          heading: "Say what you do, clearly",
          subheading: "One sentence on who it is for and why it is worth their time.",
          ctaLabel: "Get started",
          ctaHref: "#contact",
          background: "accent",
          backgroundImage: "",
        },
      },
    ],
  },
  {
    id: "about",
    name: "About us",
    description: "A heading and two short paragraphs for your story.",
    category: "intro",
    blocks: [
      { type: "heading", props: { text: "About us", level: "h2", size: "heading", align: "left" } },
      {
        type: "richtext",
        props: {
          html: "Tell visitors who you are and what you care about.\n\nAdd a second paragraph on how you work, or what makes you different.",
          size: "lg",
          align: "left",
        },
      },
    ],
  },
  {
    id: "features-three",
    name: "Three features",
    description: "A heading, a short intro and three feature cards.",
    category: "features",
    blocks: [
      { type: "heading", props: { text: "Why choose us", level: "h2", size: "heading", align: "center" } },
      { type: "richtext", props: { html: "A line that frames the three points below.", size: "lg", align: "center" } },
      {
        type: "cardgrid",
        props: {
          cards: [
            { title: "Made for you", body: "Describe the first thing that sets you apart.", href: "" },
            { title: "Done properly", body: "Describe the second thing that sets you apart.", href: "" },
            { title: "Easy to start", body: "Describe the third thing that sets you apart.", href: "" },
          ],
          columns: 3,
        },
      },
    ],
  },
  {
    id: "services-grid",
    name: "Services grid",
    description: "Four service cards in two columns, each can link to a page.",
    category: "features",
    blocks: [
      { type: "heading", props: { text: "What we offer", level: "h2", size: "heading", align: "left" } },
      {
        type: "cardgrid",
        props: {
          cards: [
            { title: "Service one", body: "A sentence on what is included.", href: "" },
            { title: "Service two", body: "A sentence on what is included.", href: "" },
            { title: "Service three", body: "A sentence on what is included.", href: "" },
            { title: "Service four", body: "A sentence on what is included.", href: "" },
          ],
          columns: 2,
        },
      },
    ],
  },
  {
    id: "pricing-three",
    name: "Pricing tiers",
    description: "Three plan cards under a heading. Edit the names and prices.",
    category: "conversion",
    blocks: [
      { type: "heading", props: { text: "Simple pricing", level: "h2", size: "heading", align: "center" } },
      {
        type: "cardgrid",
        props: {
          cards: [
            { title: "Starter", body: "For trying it out. Describe what is included.", href: "#contact" },
            { title: "Standard", body: "For most people. Describe what is included.", href: "#contact" },
            { title: "Premium", body: "For the full service. Describe what is included.", href: "#contact" },
          ],
          columns: 3,
        },
      },
    ],
  },
  {
    id: "testimonials",
    name: "Customer testimonials",
    description: "A heading and two customer quotes.",
    category: "social-proof",
    blocks: [
      { type: "heading", props: { text: "What people say", level: "h2", size: "heading", align: "center" } },
      {
        type: "testimonial",
        props: { quote: "Replace this with a real quote from a happy customer.", author: "First Last", role: "Customer" },
      },
      {
        type: "testimonial",
        props: { quote: "A second quote works best from a different kind of customer.", author: "First Last", role: "Customer" },
      },
    ],
  },
  {
    id: "call-to-action",
    name: "Call to action",
    description: "A closing nudge: a headline, one line and a centred button.",
    category: "conversion",
    blocks: [
      { type: "heading", props: { text: "Ready to get started?", level: "h2", size: "display", align: "center" } },
      { type: "richtext", props: { html: "One line on what happens when they click.", size: "lg", align: "center" } },
      { type: "button", props: { label: "Contact us", href: "#contact", variant: "primary", align: "center" } },
    ],
  },
  {
    id: "faq",
    name: "Frequently asked questions",
    description: "A heading and a ready-made question list.",
    category: "support",
    blocks: [
      { type: "heading", props: { text: "Questions, answered", level: "h2", size: "heading", align: "left" } },
      {
        type: "faq",
        props: {
          items: [
            { question: "What is included?", answer: "Replace with a short, direct answer." },
            { question: "How long does it take?", answer: "Replace with a short, direct answer." },
            { question: "How do I get in touch?", answer: "Replace with a short, direct answer." },
          ],
        },
      },
    ],
  },
  {
    id: "newsletter",
    name: "Newsletter signup",
    description: "A heading and an email box with a consent tick. Sign-ups are collected like any form and exported with contacts.export.",
    category: "support",
    blocks: [
      { type: "heading", props: { text: "Stay in the loop", level: "h2", size: "heading", align: "left" } },
      {
        type: "form",
        props: {
          heading: "Get updates by email",
          fields: [
            { type: "email", label: "Email", name: "email", required: true, options: "" },
            { type: "checkbox", label: "I agree to receive occasional emails", name: "consent", required: true, options: "" },
          ],
          submitLabel: "Subscribe",
          successMessage: "Thanks, you're on the list.",
          turnstileEnabled: false,
        },
      },
    ],
  },
  {
    id: "contact",
    name: "Contact details",
    description: "A heading, your contact details and a button to email you.",
    category: "support",
    blocks: [
      { type: "heading", props: { text: "Get in touch", level: "h2", size: "heading", align: "left" } },
      {
        type: "contactdetails",
        props: { heading: "Contact us", email: "hello@example.com", phone: "", address: "" },
      },
    ],
  },
];

/** Looks a preset up by id — undefined for an unknown id, never a guess. */
export function getSectionPreset(id: string): SectionPreset | undefined {
  return SECTION_PRESETS.find((preset) => preset.id === id);
}

/**
 * The blocks of a preset with a fresh id from `newId` on each one, in order.
 * Props are cloned, so editing an inserted block never mutates the preset.
 */
export function instantiateSection(preset: SectionPreset, newId: () => string): Array<SectionBlock & { id: string }> {
  return preset.blocks.map((block) => ({ id: newId(), type: block.type, props: structuredClone(block.props) }));
}
