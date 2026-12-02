const path = require('path')
const express = require('express')
const WebSocket = require('ws')

let state = {}

const app = express()

app.use('/', express.static(path.join(__dirname, 'public')))

// /blog and /blog/<post-id> are the main page in blog mode (main.js reads the path)
app.get(['/blog', '/blog/:post'], (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')))

// /<project-id> (e.g. /return) is the main page with that project open (main.js reads the path).
// Only ids of projects listed in index.html (not commented out), plus old renamed ids; anything else 404s
const fs = require('fs')
const renamedProjects = ['synthetic-velocity']
app.get('/:project', (req, res, next) => {
  const html = fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '')
  const ids = [...html.matchAll(/<li\s+id="([^"]+)"\s+class="proj/g)].map((m) => m[1])
  if (!ids.includes(req.params.project) && !renamedProjects.includes(req.params.project)) return next()
  res.sendFile(path.join(__dirname, 'public', 'index.html'))
})

// local editing of text posts, only with BLOG_EDIT=1 (npm run dev). Never set
// on the server: there every request arrives from nginx on localhost, so this
// switch is what keeps the route off the live site
if (process.env.BLOG_EDIT === '1') {
  const fs = require('fs')
  const { execFile } = require('child_process')
  const blogDir = path.join(__dirname, 'public', 'assets', 'blog')
  const manifest = path.join(__dirname, 'blog.json')
  let building = Promise.resolve()

  app.get('/__blog-edit', (req, res) => res.json({ edit: true }))

  // body: { time, text } -> writes the post's .txt file, then rebuilds the blog
  app.post('/__blog-edit', express.json({ limit: '1mb' }), (req, res) => {
    const { time, text } = req.body || {}
    const post = JSON.parse(fs.readFileSync(manifest, 'utf8')).posts.find((p) => String(p.time) === String(time))
    // a text post is a folder holding one .txt (or, from before folders, a loose .txt)
    let file = post && path.join(blogDir, post.path)
    if (file && fs.existsSync(file) && fs.statSync(file).isDirectory()) {
      const names = fs.readdirSync(file).filter((n) => !n.startsWith('.'))
      file = names.length === 1 && /\.txt$/i.test(names[0]) ? path.join(file, names[0]) : null
    }
    if (!file || !/\.txt$/i.test(file) || typeof text !== 'string') return res.status(400).json({ error: 'not a text post' })
    fs.writeFileSync(file, text.endsWith('\n') ? text : text + '\n')
    building = building.then(
      () => new Promise((done) => execFile(process.execPath, [path.join(__dirname, 'build-blog.js')], () => done()))
    )
    building.then(() => res.json({ saved: path.relative(blogDir, file) }))
  })

  console.log('blog editing on: text posts are editable in the browser')
}

app.listen(2000)
console.log('WWW listening on http://localhost:2000')

const wss = new WebSocket.Server({ port: 2001 })

wss.broadcast = function broadcast(data) {
  wss.clients.forEach(function each(client) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(data)
    }
  })
} 

wss.on('connection', function connection(ws) {

  ws.send(JSON.stringify(state))

  ws.on('message', function incoming(raw) {
    const data = raw.toString()

    try {
      state = JSON.parse(data)
    } catch (e) {
      return
    }

    wss.clients.forEach(function each(client) {
      if (client !== ws && client.readyState === WebSocket.OPEN) {
        client.send(data)
      }
    })
  }) 
})
