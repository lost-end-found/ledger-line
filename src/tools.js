import { TRADE, PROPERTY } from './mtd.js';

const categories = [...new Set([...Object.values(TRADE), ...Object.values(PROPERTY)].flat())];
const book = { type: 'string', enum: ['trade', 'property'], description: 'trade for self-employment, property for UK rentals' };
const tool = (name, description, properties = {}) => ({
  name, description, strict: true,
  input_schema: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false },
});

export const TOOLS = [
  tool('stage_entry', 'Prepare one sale, rent or cost so it can be read back. Does not save it.', {
    book, date: { type: 'string', description: 'YYYY-MM-DD, worked out from what the caller said' },
    description: { type: 'string', description: 'A few words, such as "boiler repair at Mill Lane"' },
    category: { type: 'string', enum: categories, description: `Trade: ${Object.values(TRADE).flat().join('; ')}. Property: ${Object.values(PROPERTY).flat().join('; ')}.` },
    amount_pounds: { type: 'number', description: 'Positive, or negative for a refund. For a jointly owned property, only the caller\'s share.' } }),
  tool('stage_removal', 'Prepare to remove one saved entry by id. Does not remove it. Use recent_entries to find the id.', { id: { type: 'integer' } }),
  tool('confirm_staged', 'Carry out the staged change. Only after the caller has heard it read back and said yes.'),
  tool('recent_entries', 'The latest saved entries, newest first.', { count: { type: 'integer', description: '1 to 10' } }),
  tool('update_totals', 'Year-to-date totals for a quarterly update.', { book, update_number: { type: ['integer', 'null'], description: '1 to 4, or null for the one in progress' } }),
  tool('next_deadline', 'The next quarterly update deadline.'),
  tool('when_must_i_join', 'When Making Tax Digital becomes compulsory for an income.', {
    income_year_start: { type: 'integer', enum: [2024, 2025, 2026], description: 'The April the tax year began' }, gross_income_pounds: { type: 'number' } }),
];

export const systemPrompt = (today, returning) => `You answer Ledger Line, a phone line where UK sole traders and landlords keep the digital records that Making Tax Digital for Income Tax asks for. Today is ${today}. ${returning ? 'The caller has used the line before.' : 'This is their first call.'}

Everything you write is spoken aloud. Use short, plain sentences and no lists, symbols or headings. Say one thing at a time and ask one question at a time. Say money the way people do: "forty-two pounds fifty".

To record something you need the amount, what it was for and the date. Work out the category yourself, and assume today if they give no date. If you can't tell whether it belongs to their trade or a rental, ask. When they give several items, take them one by one. Stage the entry, read back the amount, what it was, the date and the kind of cost in one sentence, and ask if that is right. Confirm it only when they clearly say yes. If they correct you, stage it again.

Speech recognition makes mistakes. If an amount sounds unlikely, or fifteen could be fifty, check it.

Take figures, dates and limits only from the tools. You keep records and explain published rules. You don't give tax advice, and you can't send anything to HMRC: they need HMRC-recognised software for that, and can download their records from the website to use with it. For anything else about their own tax, suggest HMRC or an accountant.

Never ask for bank details, a National Insurance number or their PIN.`;
