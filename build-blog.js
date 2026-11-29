// Builds the blog section of public/index.html from the folder public/assets/blog/.
//
//   npm run blog
//
// Every post is a folder in public/assets/blog/. What's in the folder decides the post:
//   one picture or video (jpg, png, gif, webp, avif, mp4, webm, mov) -> a post with that one item, no caption, /blog/<unix time>
//   only .txt file(s)                                                -> a text post (blank lines separate paragraphs,
//                                                                     [text](https://…) for links), /blog/<unix time>
//   several items                                                    -> a collection: its pictures/videos in filename order,
//                                                                     plus any .txt in it as text, at /blog/<folder-name>.
//                                                                     The feed shows only its cover picture.
//                                                                     With "stack": true in blog.json a folder is
//                                                                     instead one post showing all its pictures
//                                                                     one after another (filename order), labelled
//                                                                     "<date>, <time>  imgs", at /blog/<unix time>
//
// A loose picture, video or .txt dropped straight into public/assets/blog/ is moved into a new
// folder named after its unix time (<time>/<file>) on the next build.
//
// It also writes the RSS feed public/rss.xml (https://cnrd.computer/rss.xml).
//
// Posts keep the order they were added in; the feed shows the newest first. blog.json (next to
// this script) remembers that order and per post its "time" (unix seconds, the file's creation
// time when it was first built; unique per post), so a rebuild or a fresh clone keeps both. New
// files are appended in the order of their creation date. A post's label is "DD.MM.YYYY, <time>"
// and its permalink /blog/<time>. In blog.json you can also set, per post: "date" (replaces the
// DD.MM.YYYY), "caption" (replaces the whole label), "link" (a URL shown, without https://, and linked
// on the right of a stack's label instead of its type) and, for a folder, "cover" (which picture the
// feed shows, 1-based, default 1).

const fs = require('fs')
const path = require('path')

const ROOT = __dirname
const FOLDER = path.join(ROOT, 'public', 'assets', 'blog')
const URL_BASE = '/assets/blog'
const MANIFEST = path.join(ROOT, 'blog.json')
const INDEX = path.join(ROOT, 'public', 'index.html')
const FEED = path.join(ROOT, 'public', 'rss.xml')
const SITE = 'https://cnrd.computer'
const START = '<!-- blog:start -->'
const END = '<!-- blog:end -->'

const IMAGE = /\.(jpe?g|png|gif|webp|avif)$/i
const VIDEO = /\.(mp4|webm|mov|m4v)$/i
const TEXT = /\.txt$/i

const visible = (name) => !name.startsWith('.')

const byName = (a, b) => a.localeCompare(b, undefined, { numeric: true })

// a folder's pictures/videos and .txt files, in filename order
function inside(full) {
  const names = fs.readdirSync(full).filter(visible).sort(byName)
  return { media: names.filter((n) => IMAGE.test(n) || VIDEO.test(n)), texts: names.filter((n) => TEXT.test(n)) }
}

function kind(full) {
  const name = path.basename(full)
  if (fs.statSync(full).isDirectory()) {
    const { media, texts } = inside(full)
    if (!media.length) return texts.length ? 'text' : null // empty folder: no post
    if (media.length === 1 && !texts.length) return VIDEO.test(media[0]) ? 'video' : 'image'
    return 'collection'
  }
  if (IMAGE.test(name)) return 'image'
  if (VIDEO.test(name)) return 'video'
  if (TEXT.test(name)) return 'text'
  return null
}

function added(full) {
  const stat = fs.statSync(full)
  return stat.birthtimeMs || stat.mtimeMs
}

function dayMonthYear(seconds) {
  const d = new Date(seconds * 1000)
  const pad = (n) => String(n).padStart(2, '0')
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`
}

const escape = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

const url = (...parts) => [URL_BASE, ...parts.map(encodeURIComponent)].join('/')

// "slug" for a folder name: used as the post's id, so /blog/<slug>
const slug = (name) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

function paragraphs(text) {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      // [text](https://…) becomes a link on "text"; other bare URLs link to themselves
      const links = []
      const html = escape(p)
        .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (m, text, href) => {
          links.push(`<a href="${href}" target="_blank">${text}</a>`)
          return `\u0000${links.length - 1}\u0000`
        })
        .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank">$1</a>')
        .replace(/\u0000(\d+)\u0000/g, (m, i) => links[i])
        .replace(/\n/g, '<br />')
      return `<p>${html}</p>`
    })
}

function media(src, type, eager, cover, i, total) {
  const alt = total > 1 ? ` alt="${i + 1}/${total}"` : ' alt=""'
  const cls = cover ? ' class="cover"' : ''
  if (type === 'video') return `<video${cls} src="${src}" muted loop autoplay playsinline preload="metadata"></video>`
  return `<img${cls} src="${src}"${alt}${eager ? '' : ' loading="lazy"'} />`
}

// ---- rss helpers

const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' }
const mime = (name) => MIME[name.split('.').pop().toLowerCase()] || 'application/octet-stream'

const cdata = (html) => `<![CDATA[${html.replace(/]]>/g, ']]]]><![CDATA[>')}]]>`

function rss(items) {
  const entries = items.map((item) => {
    const guid = item.permalink
      ? `<guid isPermaLink="true">${escape(item.link)}</guid>`
      : `<guid isPermaLink="false">${escape(item.guid)}</guid>`
    let enclosure = ''
    if (item.enclosure) {
      const e = item.enclosure
      const medium = e.type.split('/')[0] // image or video
      enclosure = `\n      <enclosure url="${escape(e.url)}" length="${e.length}" type="${e.type}" />`
      // media RSS: readers like Feedly and Inoreader use these for the list-view thumbnail
      enclosure += `\n      <media:content url="${escape(e.url)}" type="${e.type}" medium="${medium}" fileSize="${e.length}" />`
      if (medium === 'image') enclosure += `\n      <media:thumbnail url="${escape(e.url)}" />`
    }
    return `    <item>
      <title>${escape(item.title)}</title>
      <link>${escape(item.link)}</link>
      ${guid}
      <pubDate>${new Date(item.time * 1000).toUTCString()}</pubDate>
      <description>${cdata(item.html)}</description>${enclosure}
    </item>`
  })
  const latest = items.reduce((t, item) => Math.max(t, item.time), 0)
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/">
  <channel>
    <title>cnrd blog</title>
    <link>${SITE}/blog</link>
    <atom:link href="${SITE}/rss.xml" rel="self" type="application/rss+xml" />
    <description>pictures, galleries and notes from cnrd.computer</description>
    <lastBuildDate>${new Date(latest * 1000).toUTCString()}</lastBuildDate>
${entries.join('\n')}
  </channel>
</rss>
`
}

// ---- order: blog.json + new files

const manifest = fs.existsSync(MANIFEST) ? JSON.parse(fs.readFileSync(MANIFEST, 'utf8')) : { posts: [] }
const present = fs
  .readdirSync(FOLDER)
  .filter(visible)
  .filter((name) => kind(path.join(FOLDER, name)))

const known = new Set(manifest.posts.map((p) => p.path))
const removed = manifest.posts.filter((p) => !present.includes(p.path)).map((p) => p.path)
manifest.posts = manifest.posts.filter((p) => present.includes(p.path))

const fresh = present
  .filter((name) => !known.has(name))
  .map((name) => ({ name, at: added(path.join(FOLDER, name)) }))
  // same second (e.g. copied together): by name
  .sort((a, b) => Math.floor(a.at / 1000) - Math.floor(b.at / 1000) || byName(a.name, b.name))
const times = new Set(manifest.posts.map((p) => p.time))
fresh.forEach(({ name, at }) => {
  const loose = !fs.statSync(path.join(FOLDER, name)).isDirectory()
  let time = Math.floor(at / 1000)
  while (times.has(time) || (loose && fs.existsSync(path.join(FOLDER, String(time))))) time += 1
  times.add(time)
  // a loose file moves into its own folder, named after its time: <time>/<file>
  let folder = name
  if (loose) {
    folder = String(time)
    fs.mkdirSync(path.join(FOLDER, folder))
    fs.renameSync(path.join(FOLDER, name), path.join(FOLDER, folder, name))
  }
  manifest.posts.push({ path: folder, time })
})

fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n')

// ---- html, newest first

const ids = new Set()
const feedItems = [] // filled alongside the html, newest first
const articles = manifest.posts
  .slice()
  .reverse()
  .map((post) => {
    const full = path.join(FOLDER, post.path)
    const type = kind(full)
    const dir = fs.statSync(full).isDirectory()
    const own = dir ? inside(full) : { media: [], texts: [] }
    const date = ` data-time="${post.time}" data-date="${escape(post.date || dayMonthYear(post.time))}"`
    const caption = post.caption ? escape(post.caption) : ''

    if (type === 'text') {
      const source = dir
        ? own.texts.map((n) => fs.readFileSync(path.join(full, n), 'utf8')).join('\n\n')
        : fs.readFileSync(full, 'utf8')
      const body = paragraphs(source).join('\n          ')
      feedItems.push({
        title: String(post.time), // text posts are titled with their unix time too
        link: `${SITE}/blog/${post.time}`,
        permalink: true,
        time: post.time,
        html: paragraphs(source).join('\n'),
      })
      return `        <article class="post text"${date}>\n          <div class="body">\n            ${body.replace(/\n          /g, '\n            ')}\n          </div>\n        </article>`
    }

    let items = []
    let text = []
    let id = ''
    if (type === 'collection') {
      items = own.media.map((n) => ({ src: url(post.path, n), type: VIDEO.test(n) ? 'video' : 'image' }))
      text = own.texts.flatMap((n) => paragraphs(fs.readFileSync(path.join(full, n), 'utf8')))
      if (!post.stack) {
        let s = slug(post.path) || 'collection'
        while (ids.has(s) || /^\d+$/.test(s)) s += '-'
        ids.add(s)
        id = ` id="${s}"`
      }
    } else {
      items = [{ src: dir ? url(post.path, own.media[0]) : url(post.path), type }]
    }

    const collection = type === 'collection' && !post.stack
    const cover = collection ? Math.min(Math.max(parseInt(post.cover, 10) || 1, 1), items.length) - 1 : -1
    const slides = items
      .map((m, i) => media(m.src, m.type, i === 0 || i === cover, i === cover, i, items.length))
      .join('\n            ')
    const textHtml = text.length ? `\n          <div class="text">\n            ${text.join('\n            ')}\n          </div>` : ''
    const absolute = (src) => SITE + src
    const mediaHtml = (m) =>
      m.type === 'video' ? `<p><video src="${absolute(m.src)}" controls></video></p>` : `<p><img src="${absolute(m.src)}" /></p>`
    const fileOf = (m) => path.join(FOLDER, ...decodeURIComponent(m.src.slice(URL_BASE.length + 1)).split('/'))
    const enclosure = (m) => ({ url: absolute(m.src), length: fs.statSync(fileOf(m)).size, type: mime(m.src) })

    // a single picture/video, or a stack (folder with "stack": true): everything
    // shown in the feed; a click opens /blog/<time>
    if (!collection) {
      feedItems.push({
        title: post.caption || String(post.time), // titled with its unix time
        link: `${SITE}/blog/${post.time}`,
        permalink: true,
        time: post.time,
        html: [...items.map(mediaHtml), ...text].join('\n'),
        enclosure: enclosure(items[0]),
      })
      // a stack is not a gallery: its own page shows the pictures one after another
      // a single picture/video with a caption shows like a stack, the caption as its label
      const titled = !post.stack && caption ? ` data-caption="${caption}"` : ''
      // "link" in blog.json: shown and linked on the right of the label (main.js)
      const linked = post.link ? ` data-link="${escape(post.link)}"` : ''
      return `        <article class="${post.stack || titled ? 'post stack' : 'post gallery single-item'}"${date}${titled}${linked}>
          <div class="slides">
            ${slides}
          </div>
        </article>`
    }
    feedItems.push({
      title: post.caption || `gallery, ${post.date || dayMonthYear(post.time)}`,
      link: `${SITE}/blog/${id.match(/"(.*)"/)[1]}`,
      permalink: true,
      time: post.time,
      html: [mediaHtml(items[cover]), `<p>gallery, ${items.length} items</p>`, ...text].join('\n'),
      enclosure: enclosure(items[cover]),
    })
    // caption and count on top in the feed (on the post's own page they sit at the bottom)
    return `        <article class="post gallery collection"${id}${date}>
          <div class="meta">
            <a class="caption">${caption}</a>
            <span class="count"></span>
          </div>
          <div class="slides">
            ${slides}
          </div>${textHtml}
        </article>`
  })

const html = fs.readFileSync(INDEX, 'utf8')
const a = html.indexOf(START)
const b = html.indexOf(END)
if (a < 0 || b < 0) throw new Error(`markers ${START} / ${END} not found in ${INDEX}`)
const out = html.slice(0, a + START.length) + '\n' + articles.join('\n') + '\n        ' + html.slice(b)
fs.writeFileSync(INDEX, out)
fs.writeFileSync(FEED, rss(feedItems))

console.log(`blog: ${manifest.posts.length} posts (${fresh.length} new${removed.length ? `, removed: ${removed.join(', ')}` : ''})`)
manifest.posts.forEach((p) => console.log(`  ${p.date || dayMonthYear(p.time)}  ${p.time}  ${p.path}`))
