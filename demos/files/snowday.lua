-- Snow day: a small game for LÖVE 0.10, written for the Simdows demos. Move the mitten, catch presents, dodge coal.
local W, H, t, score, best, lives, over = 800, 600, 0, 0, 0, 3, false
local things, flakes, sparks, mitten, wait = {}, {}, {}, { x = 400, y = 545 }, 0
local colors = { { 226, 72, 84 }, { 62, 168, 116 }, { 82, 128, 230 }, { 236, 176, 62 }, { 176, 96, 206 } }
local snd = {}

local function tone(freqs, len)
  local rate, n = 22050, 0
  local d = love.sound.newSoundData(math.floor(rate * len * #freqs), rate, 16, 1)
  for _, f in ipairs(freqs) do
    for i = 0, rate * len - 1 do
      if n < d:getSampleCount() then d:setSample(n, math.sin(2 * math.pi * f * i / rate) * 0.25 * (1 - i / (rate * len))) end
      n = n + 1
    end
  end
  return love.audio.newSource(d)
end

local function start()
  things, sparks, score, lives, over, wait, first = {}, {}, 0, 3, false, 0, false
end

function love.load()
  love.window.setTitle("Snow day")
  love.window.setMode(W, H)
  love.mouse.setVisible(false)
  math.randomseed(os.time())
  for i = 1, 160 do flakes[i] = { x = math.random(W), y = math.random(H), r = 1 + math.random() * 2.5, p = math.random() * 6 } end
  big, small = love.graphics.newFont(40), love.graphics.newFont(18)
  snd.catch, snd.miss, snd.coal = tone({ 660, 990 }, 0.07), tone({ 300, 220 }, 0.12), tone({ 140, 90 }, 0.18)
  start()
  over, first = true, true
end

local function burst(x, y, c)
  for i = 1, 26 do
    local a, v = math.random() * 6.283, 60 + math.random() * 190
    sparks[#sparks + 1] = { x = x, y = y, vx = math.cos(a) * v, vy = math.sin(a) * v - 80, l = 1, c = c }
  end
end

function love.update(dt)
  dt = math.min(dt, 0.05)
  t = t + dt
  for _, f in ipairs(flakes) do
    f.y = f.y + (18 + f.r * 22) * dt
    f.x = (f.x + math.sin(t + f.p) * 14 * dt) % W
    if f.y > H then f.y = -4 end
  end
  for i = #sparks, 1, -1 do
    local s = sparks[i]
    s.x, s.y, s.vy, s.l = s.x + s.vx * dt, s.y + s.vy * dt, s.vy + 420 * dt, s.l - dt * 1.4
    if s.l <= 0 then table.remove(sparks, i) end
  end
  if over then return end
  local mx = love.mouse.getX()
  if love.keyboard.isDown("left") then mx = mitten.x - 9 end
  if love.keyboard.isDown("right") then mx = mitten.x + 9 end
  mitten.x = math.max(45, math.min(W - 45, mx))
  wait = wait - dt
  if wait <= 0 then
    wait = math.max(0.28, 0.95 - score * 0.012)
    things[#things + 1] = { x = math.random(50, W - 50), y = -30, v = 150 + score * 3 + math.random(70), a = 0, s = math.random() * 3 - 1.5, coal = math.random() < 0.24, c = colors[math.random(#colors)] }
  end
  for i = #things, 1, -1 do
    local o = things[i]
    o.y, o.a = o.y + o.v * dt, o.a + o.s * dt
    if o.y > mitten.y - 34 and o.y < mitten.y + 20 and math.abs(o.x - mitten.x) < 52 then
      table.remove(things, i)
      if o.coal then
        lives = lives - 1; snd.coal:stop(); snd.coal:play(); burst(o.x, o.y, { 70, 70, 80 })
      else
        score = score + 1; snd.catch:stop(); snd.catch:play(); burst(o.x, o.y, o.c)
      end
    elseif o.y > H + 30 then
      table.remove(things, i)
      if not o.coal then lives = lives - 1; snd.miss:stop(); snd.miss:play() end
    end
  end
  if lives <= 0 then over, best = true, math.max(best, score) end
end

local function tree(x, y, s)
  love.graphics.setColor(20, 52, 60)
  for i = 0, 2 do love.graphics.polygon("fill", x - (46 - i * 11) * s, y - i * 34 * s, x + (46 - i * 11) * s, y - i * 34 * s, x, y - (62 + i * 34) * s) end
end

function love.draw()
  local g = love.graphics
  for i = 0, 29 do local k = i / 29; g.setColor(14 + 50 * k, 20 + 66 * k, 52 + 92 * k); g.rectangle("fill", 0, i * 20, W, 21) end
  g.setColor(246, 240, 214); g.circle("fill", 660, 100, 42, 48)
  tree(90, 560, 1.5); tree(210, 565, 1); tree(610, 565, 1.2); tree(735, 560, 1.7)
  g.setColor(226, 236, 248); g.ellipse("fill", W / 2, H + 60, W * 0.75, 130, 80)
  for _, f in ipairs(flakes) do g.setColor(255, 255, 255, 200); g.circle("fill", f.x, f.y, f.r, 8) end
  for _, o in ipairs(things) do
    g.push(); g.translate(o.x, o.y); g.rotate(o.a)
    if o.coal then
      g.setColor(34, 34, 42); g.polygon("fill", -20, 4, -10, -16, 8, -18, 21, -2, 12, 17, -9, 18); g.setColor(82, 82, 96); g.polygon("fill", -8, -10, 4, -13, 1, -3)
    else
      g.setColor(o.c); g.rectangle("fill", -19, -16, 38, 34, 3, 3); g.setColor(255, 246, 214); g.rectangle("fill", -4, -16, 8, 34); g.rectangle("fill", -19, -4, 38, 7); g.ellipse("fill", -8, -20, 8, 5, 16); g.ellipse("fill", 8, -20, 8, 5, 16)
    end
    g.pop()
  end
  g.setColor(206, 58, 72); g.rectangle("fill", mitten.x - 34, mitten.y - 26, 68, 52, 24, 24); g.ellipse("fill", mitten.x - 40, mitten.y - 2, 14, 20, 24); g.setColor(250, 250, 255); g.rectangle("fill", mitten.x - 34, mitten.y + 18, 68, 18, 8, 8)
  for _, s in ipairs(sparks) do g.setColor(s.c[1], s.c[2], s.c[3], 255 * s.l); g.rectangle("fill", s.x - 3, s.y - 3, 6, 6) end
  g.setColor(255, 255, 255); g.setFont(small); g.print("Presents " .. score, 20, 16); g.print("Best " .. best, 20, 40)
  for i = 1, lives do g.setColor(236, 84, 96); g.circle("fill", W - 20 - i * 28, 28, 9, 20) end
  if over then
    g.setColor(0, 0, 0, 130); g.rectangle("fill", 0, 210, W, 170); g.setColor(255, 255, 255); g.setFont(big); g.printf(first and "Snow day" or score == 1 and "1 present caught" or score .. " presents caught", 0, 240, W, "center"); g.setFont(small); g.printf(first and "Catch the presents, dodge the coal. Click to start" or "Click to play again", 0, 310, W, "center")
  end
end

function love.mousepressed() if over then start() end end
function love.keypressed(k) if k == "escape" then love.event.quit() elseif over then start() end end
