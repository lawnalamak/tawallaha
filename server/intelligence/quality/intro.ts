/**
 * Removes a self-introduction, and a greeting the customer did not give, from the start of a reply.
 * A reply that would be left empty, or an answer to "who are you", is kept as it is.
 */
const loose = (word: string) => [...word].join('\\p{M}*') + '\\p{M}*'
const hello = ['أهلا', 'اهلا', 'مرحبا', 'يا هلا', 'هلا', 'hi', 'hello', 'hey'].map(loose).join('|')
const more = ['وسهلا', 'بكم', 'بك', 'فيك', 'there', 'again'].map(loose).join('|')
const greeting = new RegExp(`^(?:(?:${hello})(?:\\s+(?:${more}))?\\s*[.!،,]+\\s*)+`, 'iu')
const self =
  /^(?:(?:أنا|انا|معك) تولاها|I(?:['’]m| am) Tawallaha)(?![\p{L}])[^.!?؟\n]{0,60}[.!]+\s*/iu
const whoAreYou = /(?:من|مين) (?:أنت|انت|إنت)|من تكون|وش اسمك|شو اسمك|who are you|what are you/iu
const greeted = /سلام|هلا|مرحبا|أهلا|اهلا|صباح|مساء|\b(?:hi|hello|hey)\b/iu

export function withoutIntro(reply: string, message: string) {
  if (whoAreYou.test(message)) return reply
  const rest = greeted.test(message.replace(/\p{M}/gu, '')) ? reply : reply.replace(greeting, '')
  return rest.replace(self, '').trim() || reply
}
