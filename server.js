const express = require('express');
const session = require('express-session');
const mongoose = require('mongoose');
const path = require('path');
require('dotenv').config();

const User = require('./models/user');
const Event = require('./models/event');

const app = express();

// Connect MongoDB
mongoose.connect(process.env.MONGODB_URI);

// View engine & static files
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.static(path.join(__dirname, 'public')));

// Form parsing
app.use(express.urlencoded({ extended: true }));

// Session
app.use(session({
  secret: 'eventhub-secret',
  resave: false,
  saveUninitialized: false
}));

// Inject current user
app.use((req, res, next) => {
  res.locals.currentUser = req.session.user;
  next();
});

function requireLogin(req, res, next) {
  if (!req.session.user) {
    return res.redirect('/login');
  }
  next();
}

// Routes-------------------------------------

app.get('/', (req, res) => {
  res.redirect('/login');
});

// Login page
app.get('/login', (req, res) => {
  res.render('auth/login', { error: null });
});

// Login submit
app.post('/login', async (req, res) => {
  const { username, password } = req.body;

  const user = await User.findOne({ username, password });

  if (!user) {
    return res.render('auth/login', { error: 'Invalid username or password' });
  }

  req.session.user = { _id: user._id, username: user.username, role: user.role };
  res.redirect('/home');
});

// Logout
app.get('/logout', (req, res) => {
  req.session.destroy(() => {
    res.redirect('/login');
  });
});

// Display register page
app.get('/register', (req, res) => {
  res.render('auth/register', { error: null });
});

// Handle register form submission
app.post('/register', async (req, res) => {
  const { username, name, phone, password } = req.body;

  // Check for empty fields
  if (!username || !name || !phone || !password) {
    return res.render('auth/register', { error: "Please fill in all fields." });
  }

  // Check duplicate student ID
  const exist = await User.findOne({ username });
  if (exist) {
    return res.render('auth/register', { error: "Student ID already exists." });
  }

  // Create user
  await User.create({ username, name, phone, password });

  // Success → alert + redirect
  return res.send(`
    <script>
      alert("Registration successful! Please login now.");
      window.location.href = "/login";
    </script>
  `);
});

app.get('/forgot-password', (req, res) => {
  res.render('auth/forgot-password', { error: null });
});

app.post('/forgot-password/send-code', async (req, res) => {
  const { phone } = req.body;

  const user = await User.findOne({ phone });
  if (!user) {
    return res.render('auth/forgot-password', { error: "Phone number not found." });
  }

  // Generate 6-digit code
  const code = Math.floor(100000 + Math.random() * 900000).toString();

app.post('/forgot-password/reset', async (req, res) => {
  const { phone, code, newPassword } = req.body;

  const s = req.session.resetPassword;
  if (!s) {
    return res.render('auth/forgot-password', { error: "Verification expired." });
  }

  if (s.phone !== phone || s.code !== code) {
    return res.render('auth/reset-password', {
      error: "Incorrect verification code.",
      phone,
      notice: null
    });
  }

  // 真正 update password
  await User.findByIdAndUpdate(s.username, { password: newPassword });

  // 用完就清走 session 裏面嘅 reset 資料
  delete req.session.resetPassword;

  // 成功提示 + 回 login 頁
  return res.send(`
    <script>
      alert("Password reset successfully. Please login.");
      window.location.href = "/login";
    </script>
  `);
});

  // Save to session
  req.session.resetPassword = {
    username: user._id.toString(),
    phone,
    code
  };


  return res.render('auth/reset-password', {
    error: null,
    phone,
    notice: `Verification code (demo): ${code}`
  });
});



// Home page (M17)
app.get('/home', requireLogin, async (req, res) => {
  try {
    // Get up to 6 upcoming events, sorted by dateTime
    const upcomingEvents = await Event.find().sort({ dateTime: 1 }).limit(6);

    // First 3 events -> used as banner cards (★ 加上 id)
    const banners = upcomingEvents.slice(0, 3).map(ev => ({
      id: ev._id.toString(),
      title: ev.title,
      subtitle: `${ev.location} · ${ev.dateTime.toLocaleString()}`
    }));

    // Next 3 events -> used as "recommended" cards (★ 加上 id)
    const recommendedEvents = upcomingEvents.slice(3, 6).map(ev => ({
      id: ev._id.toString(),
      title: ev.title,
      time: ev.dateTime.toLocaleString(),
      location: ev.location
    }));

    // Simple dynamic announcements based on real data
    const announcements = [];

    if (upcomingEvents.length === 0) {
      announcements.push('No upcoming events yet. Please check again later.');
    } else {
      announcements.push(`Total upcoming events: ${upcomingEvents.length}.`);

      const nextEvent = upcomingEvents[0];
      announcements.push(
        `Next event: ${nextEvent.title} at ${nextEvent.location} on ${nextEvent.dateTime.toLocaleString()}.`
      );
    }

    res.render('home', {
      banners,
      recommendedEvents,
      announcements
    });
  } catch (err) {
    console.error('Error loading home page:', err);
    // fallback if error happens
    res.render('home', {
      banners: [],
      recommendedEvents: [],
      announcements: ['Failed to load events. Please try again later.']
    });
  }
});


// Events list page (M18 + M19)
app.get('/events', requireLogin, async (req, res) => {
  const { q, tag } = req.query;
  const filter = {};

  if (q) filter.title = { $regex: q, $options: 'i' };

  if (tag && tag !== 'all') filter.tags = tag;

  if (!req.session.searchHistory) {
    req.session.searchHistory = [];
  }
  if (q && q.trim() !== '') {
    req.session.searchHistory = req.session.searchHistory.filter(item => item !== q);
    req.session.searchHistory.unshift(q);
    req.session.searchHistory = req.session.searchHistory.slice(0, 5);
  }

  const hotTagsAgg = await Event.aggregate([
    { $unwind: "$tags" },
    { $group: { _id: "$tags", count: { $sum: 1 } } },
    { $sort: { count: -1 } },
    { $limit: 5 }
  ]);
  const hotTags = hotTagsAgg.map(t => t._id);

  const events = await Event.find(filter).sort({ dateTime: 1 });

  res.render('events/list', {
    events,
    query: { q: q || "", tag: tag || "all" },
    searchHistory: req.session.searchHistory,
    hotTags
  });
});


// Show full information of a single event
app.get('/events/:id', requireLogin, async (req, res) => {
  const eventId = req.params.id;

  try {
    // Find event by ID and populate creator info (if any)
    const event = await Event.findById(eventId).populate('createdBy');

    // If no event found, show a simple message (you can make a nicer 404 later)
    if (!event) {
      return res.status(404).render('info', { message: 'Event not found.' });
    }

    res.render('events/details', { event });
  } catch (err) {
    console.error('Error loading event details:', err);
    return res.status(500).render('info', { message: 'Failed to load event details.' });
  }
});


app.post('/api/user/register', async (req, res) => {
  try {
    const { username, name, phone, password } = req.body;

    if (!username || !name || !phone || !password) {
      return res.status(400).json({
        success: false,
        msg: "Missing required fields."
      });
    }

    const exist = await User.findOne({ username });
    if (exist) {
      return res.status(400).json({
        success: false,
        msg: "Username already exists."
      });
    }

    const user = await User.create({ username, name, phone, password, role: 'student' });

    return res.json({
      success: true,
      msg: "User created.",
      user: {
        id: user._id,
        username: user.username,
        name: user.name,
        phone: user.phone,
        role: user.role
      }
    });
  } catch (err) {
    console.error('API /api/user/register error:', err);
    return res.status(500).json({
      success: false,
      msg: "Server error."
    });
  }
});



app.post('/api/user/login', async (req, res) => {
  try {
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({
        success: false,
        msg: "Missing username or password."
      });
    }

    const user = await User.findOne({ username, password });

    if (!user) {
      return res.status(401).json({
        success: false,
        msg: "Invalid username or password."
      });
    }

    return res.json({
      success: true,
      msg: "Login success.",
      user: {
        id: user._id,
        username: user.username,
        name: user.name,
        role: user.role
      }
    });
  } catch (err) {
    console.error('API /api/user/login error:', err);
    return res.status(500).json({
      success: false,
      msg: "Server error."
    });
  }
});

app.get('/api/events', async (req, res) => {
  try {
    const { q, tag } = req.query;
    const filter = {};

    if (q) {
      filter.title = { $regex: q, $options: 'i' };
    }
    if (tag) {
      filter.tags = tag;
    }

    const events = await Event.find(filter).sort({ dateTime: 1 });

    return res.json({
      success: true,
      data: events
    });
  } catch (err) {
    console.error('API /api/events error:', err);
    return res.status(500).json({
      success: false,
      msg: "Server error."
    });
  }
});

app.get('/api/events/:id', async (req, res) => {
  try {
    const eventId = req.params.id;
    const event = await Event.findById(eventId).populate('createdBy');

    if (!event) {
      return res.status(404).json({
        success: false,
        msg: "Event not found."
      });
    }

    return res.json({
      success: true,
      data: event
    });
  } catch (err) {
    console.error('API /api/events/:id error:', err);
    return res.status(500).json({
      success: false,
      msg: "Server error."
    });
  }
});

app.get('/api/home/summary', async (req, res) => {
  try {
    const data = await buildHomeData();
    return res.json({
      success: true,
      ...data
    });
  } catch (err) {
    console.error('/api/home/summary error:', err);
    return res.status(500).json({
      success: false,
      msg: 'Server error'
    });
  }
});
app.get('/api/user/info', (req, res) => {
  if (!req.session.user) {
    return res.status(401).json({
      success: false,
      msg: 'Not logged in'
    });
  }

  return res.json({
    success: true,
    user: req.session.user
  });
});

app.post('/api/user/logout', (req, res) => {
  req.session.destroy(err => {
    if (err) {
      console.error('Logout error:', err);
      return res.status(500).json({
        success: false,
        msg: 'Logout failed'
      });
    }
    res.json({
      success: true,
      msg: 'Logged out'
    });
  });
});

app.post('/api/user/send-code', async (req, res) => {
  try {
    const { phone } = req.body;

    if (!phone) {
      return res.status(400).json({
        success: false,
        msg: 'Phone is required'
      });
    }

    const user = await User.findOne({ phone });
    if (!user) {
      return res.status(404).json({
        success: false,
        msg: 'Phone number not found'
      });
    }


    const code = Math.floor(100000 + Math.random() * 900000).toString();

    req.session.resetPassword = {
      username: user._id.toString(),
      phone,
      code
    };

    return res.json({
      success: true,
      msg: 'Verification code generated',
      demoCode: code
    });
  } catch (err) {
    console.error('/api/user/send-code error:', err);
    return res.status(500).json({
      success: false,
      msg: 'Server error'
    });
  }
});



app.post('/api/user/reset-password', async (req, res) => {
  try {
    const { phone, code, newPassword } = req.body;

    if (!phone || !code || !newPassword) {
      return res.status(400).json({
        success: false,
        msg: 'Missing fields'
      });
    }

    const s = req.session.resetPassword;
    if (!s) {
      return res.status(400).json({
        success: false,
        msg: 'Verification expired or not requested'
      });
    }

    if (s.phone !== phone || s.code !== code) {
      return res.status(400).json({
        success: false,
        msg: 'Incorrect phone or code'
      });
    }

    await User.findByIdAndUpdate(s.username, { password: newPassword });

    delete req.session.resetPassword;

    return res.json({
      success: true,
      msg: 'Password reset successfully'
    });
  } catch (err) {
    console.error('/api/user/reset-password error:', err);
    return res.status(500).json({
      success: false,
      msg: 'Server error'
    });
  }
});

async function buildHomeData() {
  const upcomingEvents = await Event.find().sort({ dateTime: 1 }).limit(6);

  const banners = upcomingEvents.slice(0, 3).map(ev => ({
    id: ev._id.toString(),
    title: ev.title,
    subtitle: `${ev.location} · ${ev.dateTime.toLocaleString()}`
  }));

  const recommendedEvents = upcomingEvents.slice(3, 6).map(ev => ({
    id: ev._id.toString(),
    title: ev.title,
    time: ev.dateTime.toLocaleString(),
    location: ev.location
  }));

  const announcements = [];
  if (upcomingEvents.length === 0) {
    announcements.push('No upcoming events yet. Please check again later.');
  } else {
    announcements.push(`Total upcoming events: ${upcomingEvents.length}.`);
    const nextEvent = upcomingEvents[0];
    announcements.push(
      `Next event: ${nextEvent.title} at ${nextEvent.location} on ${nextEvent.dateTime.toLocaleString()}.`
    );
  }

  return { banners, recommendedEvents, announcements };
}

app.get('/api/home/banners', async (req, res) => {
  try {
    const { banners } = await buildHomeData();
    return res.json({
      success: true,
      banners
    });
  } catch (err) {
    console.error('/api/home/banners error:', err);
    return res.status(500).json({
      success: false,
      msg: 'Server error'
    });
  }
});

app.get('/api/home/recommend-activities', async (req, res) => {
  try {
    const { recommendedEvents } = await buildHomeData();
    return res.json({
      success: true,
      activities: recommendedEvents
    });
  } catch (err) {
    console.error('/api/home/recommend-activities error:', err);
    return res.status(500).json({
      success: false,
      msg: 'Server error'
    });
  }
});

app.get('/api/home/announcements', async (req, res) => {
  try {
    const { announcements } = await buildHomeData();
    return res.json({
      success: true,
      announcements
    });
  } catch (err) {
    console.error('/api/home/announcements error:', err);
    return res.status(500).json({
      success: false,
      msg: 'Server error'
    });
  }
});

app.get('/api/activities', async (req, res) => {
  try {
    const { q, tag } = req.query;
    const filter = {};

    if (q) {
      filter.title = { $regex: q, $options: 'i' };
    }
    if (tag) {
      filter.tags = tag;
    }

    const events = await Event.find(filter).sort({ dateTime: 1 });

    return res.json({
      success: true,
      data: events
    });
  } catch (err) {
    console.error('/api/activities error:', err);
    return res.status(500).json({
      success: false,
      msg: 'Server error'
    });
  }
});

app.get('/api/activities/categories', async (req, res) => {
  try {
    const tags = await Event.distinct('tags');

    return res.json({
      success: true,
      categories: tags
    });
  } catch (err) {
    console.error('/api/activities/categories error:', err);
    return res.status(500).json({
      success: false,
      msg: 'Server error'
    });
  }
});

app.get('/api/search', async (req, res) => {
  try {
    const { type = 'activity', q } = req.query;

    if (!q || !q.trim()) {
      return res.json({
        success: true,
        type,
        data: []
      });
    }

    if (type === 'activity') {
      const filter = { title: { $regex: q, $options: 'i' } };
      const events = await Event.find(filter).sort({ dateTime: 1 });

      if (!req.session.searchHistory) req.session.searchHistory = [];
      const keyword = q.trim();
      req.session.searchHistory = req.session.searchHistory.filter(k => k !== keyword);
      req.session.searchHistory.unshift(keyword);
      req.session.searchHistory = req.session.searchHistory.slice(0, 5);

      return res.json({
        success: true,
        type,
        data: events
      });
    }

    return res.json({
      success: true,
      type,
      data: [],
      msg: 'Other types not implemented yet'
    });
  } catch (err) {
    console.error('/api/search error:', err);
    return res.status(500).json({
      success: false,
      msg: 'Server error'
    });
  }
});

app.get('/api/search/history', (req, res) => {
  const history = req.session.searchHistory || [];
  return res.json({
    success: true,
    history
  });
});

app.get('/api/search/hot', async (req, res) => {
  try {
    const hotTagsAgg = await Event.aggregate([
      { $unwind: '$tags' },
      { $group: { _id: '$tags', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 5 }
    ]);

    const hot = hotTagsAgg.map(t => ({
      keyword: t._id,
      count: t.count
    }));

    return res.json({
      success: true,
      hot
    });
  } catch (err) {
    console.error('/api/search/hot error:', err);
    return res.status(500).json({
      success: false,
      msg: 'Server error'
    });
  }
});

app.get('/api/activities/:id', async (req, res) => {
  try {
    const id = req.params.id;
    const event = await Event.findById(id).populate('createdBy');

    if (!event) {
      return res.status(404).json({
        success: false,
        msg: 'Activity not found'
      });
    }

    return res.json({
      success: true,
      data: event
    });
  } catch (err) {
    console.error('/api/activities/:id error:', err);
    return res.status(500).json({
      success: false,
      msg: 'Server error'
    });
  }
});

app.listen(process.env.PORT, () => {
  console.log(`Server running on port ${process.env.PORT}`);
});
