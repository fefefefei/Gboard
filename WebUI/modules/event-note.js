
const markdown = window.markdownit({ html: false, breaks: true, linkify: false });
markdown.disable('image');
const renderEventNote = note => markdown.render(String(note || ''));

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export { renderEventNote, escapeHtml };
