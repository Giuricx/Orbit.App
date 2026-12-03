/* ORBIT — static definitions: categories, difficulties, levels, milestones,
   the reward, and the initial challenge library. */

export const STORAGE_KEY = 'orbit.data.v1';
export const APP_VERSION = 1;

export const CATEGORIES = [
  { id: 'academic',   label: 'Academic',   icon: 'graduation', color: '#2563c9' },
  { id: 'sport',      label: 'Sport',      icon: 'bolt',       color: '#12864a' },
  { id: 'build',      label: 'Build',      icon: 'cube',       color: '#7b2ff2' },
  { id: 'knowledge',  label: 'Knowledge',  icon: 'book',       color: '#a35c00' },
  { id: 'experience', label: 'Experience', icon: 'compass',    color: '#c0246a' },
  { id: 'discipline', label: 'Discipline', icon: 'shield',     color: '#0e7490' },
];

export const DIFFICULTIES = [
  { id: 'easy',      label: 'Easy',      min: 25,   max: 75,   defaultXp: 50,   color: '#12864a' },
  { id: 'medium',    label: 'Medium',    min: 100,  max: 200,  defaultXp: 150,  color: '#a35c00' },
  { id: 'hard',      label: 'Hard',      min: 250,  max: 400,  defaultXp: 300,  color: '#b4400c' },
  { id: 'epic',      label: 'Epic',      min: 500,  max: 800,  defaultXp: 600,  color: '#7b2ff2' },
  { id: 'legendary', label: 'Legendary', min: 1000, max: 2000, defaultXp: 1000, color: '#c0246a' },
];

export const LEVELS = [
  { level: 1, name: 'Rookie',   xp: 0 },
  { level: 2, name: 'Explorer', xp: 500 },
  { level: 3, name: 'Builder',  xp: 1500 },
  { level: 4, name: 'Operator', xp: 3000 },
  { level: 5, name: 'Advanced', xp: 4000 },
  { level: 6, name: 'Elite',    xp: 5000 },
];

export const MILESTONES = [
  { id: 'first-orbit', name: 'First Orbit', xp: 250,  icon: 'orbit',    color: '#6ea8fe', requirement: 'Earn 250 XP' },
  { id: 'momentum',    name: 'Momentum',    xp: 750,  icon: 'flame',    color: '#fb923c', requirement: 'Earn 750 XP' },
  { id: 'rising',      name: 'Rising',      xp: 1500, icon: 'sparkle',  color: '#a78bfa', requirement: 'Earn 1,500 XP' },
  { id: 'trajectory',  name: 'Trajectory',  xp: 2500, icon: 'compass',  color: '#38bdf8', requirement: 'Earn 2,500 XP' },
  { id: 'beyond',      name: 'Beyond',      xp: 4000, icon: 'bolt',     color: '#f472b6', requirement: 'Earn 4,000 XP' },
  { id: 'final-orbit', name: 'Final Orbit', xp: 5000, icon: 'trophy',   color: '#fbbf24', requirement: 'Earn 5,000 XP' },
];

export const REWARD = {
  id: 'project-mac',
  title: 'PROJECT: MAC',
  tagline: 'The ultimate reward',
  xp: 5000,
  description: 'A new MacBook. Claimed only when the full trajectory is complete — 5,000 XP, real range across disciplines, and proof of a serious challenge.',
  requirements: [
    { id: 'xp',        label: 'Reach 5,000 XP',                        detail: 'Total XP earned across completed challenges' },
    { id: 'categories', label: 'Complete challenges in 3+ categories',  detail: 'Academic, Sport, Build, Knowledge, Experience, Discipline' },
    { id: 'epic',      label: 'Complete an Epic or Legendary challenge', detail: 'A single challenge of the highest tiers' },
  ],
};

/* Difficulty is derived from the XP value, following the tier ranges. */
function tierFor(xp) {
  if (xp >= 1000) return 'legendary';
  if (xp >= 500) return 'epic';
  if (xp >= 250) return 'hard';
  if (xp >= 100) return 'medium';
  return 'easy';
}

const lib = (id, title, category, xp, description) => ({
  id, title, category, xp, difficulty: tierFor(xp), description,
});

export const LIBRARY = [
  // Academic
  lib('acad-1', 'Get two grades of 9 in Mathematics and Mechanics', 'academic', 300,
    'Two top grades in the same term — Mathematics and Mechanics, both at 9.'),
  lib('acad-2', 'Get a 10 in any subject', 'academic', 150,
    'A perfect 10 on a graded assignment, test or report.'),
  lib('acad-3', 'Improve a test result compared to the previous test', 'academic', 100,
    'Beat your own previous score in the same subject.'),
  lib('acad-4', 'Achieve an agreed academic goal for a school term', 'academic', 400,
    'Set a specific term goal and hit it. Written down, then delivered.'),
  lib('acad-5', 'Learn an additional topic outside the school curriculum', 'academic', 100,
    'Study a topic beyond what school requires, on your own initiative.'),

  // Sport
  lib('sport-1', 'Reach a specific technical goal in a sport', 'sport', 150,
    'A measurable technique target: a new personal record, a clean skill, a fixed metric.'),
  lib('sport-2', 'Complete a planned training cycle', 'sport', 200,
    'Follow a written training plan from start to finish without skipping the hard weeks.'),
  lib('sport-3', 'Participate in a sporting event', 'sport', 250,
    'A competition, race, match or tournament — entered and finished.'),
  lib('sport-4', 'Learn a new sporting skill', 'sport', 100,
    'Something you could not do before, now performed reliably.'),

  // Build
  lib('build-1', 'Publish a functional project on GitHub', 'build', 250,
    'Public, working, with a README someone else could follow.'),
  lib('build-2', 'Complete a hardware project', 'build', 350,
    'Designed, assembled and working — not just parts on a desk.'),
  lib('build-3', 'Build a functional application', 'build', 400,
    'An app that does something real, start to finish, end to end.'),
  lib('build-4', 'Turn an idea into a working prototype', 'build', 500,
    'From a note in your head to a prototype you can demonstrate.'),
  lib('build-5', 'Fully document a completed project', 'build', 150,
    'Documentation good enough for a stranger to rebuild it.'),

  // Knowledge
  lib('know-1', 'Finish a book', 'knowledge', 150,
    'Cover to cover, not abandoned at chapter four.'),
  lib('know-2', 'Finish a technical book', 'knowledge', 250,
    'A dense, technical book finished — and at least something applied from it.'),
  lib('know-3', 'Learn a new skill and demonstrate it through a project', 'knowledge', 300,
    'Proof, not theory: a project that shows the skill is real.'),
  lib('know-4', 'Research an additional topic and write a summary', 'knowledge', 150,
    'Independent research, distilled into a written summary.'),

  // Experience
  lib('exp-1', 'Try an activity never done before', 'experience', 100,
    'Completely new to you — first time, no experience to fall back on.'),
  lib('exp-2', 'Visit a new place', 'experience', 100,
    'A place you have genuinely never been.'),
  lib('exp-3', 'Participate in an educational event', 'experience', 150,
    'A workshop, lecture, seminar or fair you took part in.'),
  lib('exp-4', 'Complete an agreed outdoor experience', 'experience', 200,
    'A planned outdoor challenge, agreed in advance and completed.'),

  // Discipline
  lib('disc-1', 'Complete a 7-day personal experiment', 'discipline', 150,
    'Seven days, one rule, no exceptions.'),
  lib('disc-2', 'Complete a 14-day personal experiment', 'discipline', 300,
    'Two weeks of a consistent change, tracked honestly.'),
  lib('disc-3', 'Complete a 30-day experiment without smartphone and computer', 'discipline', 800,
    'Thirty days of deliberate disconnection from phone and computer. Epic.'),
  lib('disc-4', 'Complete a personal routine for 30 days', 'discipline', 250,
    'A daily routine kept for thirty consecutive days.'),
];

export const DIFFICULTY_BY_ID = Object.fromEntries(DIFFICULTIES.map(d => [d.id, d]));
export const CATEGORY_BY_ID = Object.fromEntries(CATEGORIES.map(c => [c.id, c]));
export const LIBRARY_BY_ID = Object.fromEntries(LIBRARY.map(l => [l.id, l]));
