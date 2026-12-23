// One film per tool. Every mark() starts a chapter; static/index.html has one line of text for each.
const open = (name, sel) => async g => { await g.say(n => window.selectMainTab(n), name); await g.ready(sel); };
const lab = '#faceitPerformanceLab', steamLab = '#steamPerformanceLab';

module.exports = {
  faceit: {
    before: open('faceit', '.arena-maps'),
    async film(g) {
      g.mark(); await g.cam('.profile | .season-head', {sec: 1.4}); await g.hold(1); await g.cam(g.phone ? '.season-head' : '.arena-rating | .season-summary', {sec: 1.2}); await g.hold(2.4);
      g.mark(); await g.scroll(lab + ' .performance-chart', {sec: 1.3}); await g.cam(lab + ' .performance-chart', {sec: 1.3}); await g.hold(.9);
      await g.drag(lab + ' input[type=range]', .3, 2.4); await g.hold(.5);
      g.mark(); await g.scroll(lab, {sec: 1}); await g.cam(g.phone ? null : lab, {sec: 1}); await g.hold(.7);
      await g.click(lab + ' button[data-metric=kd]', {after: 1}); if (g.phone) { await g.scroll(lab + ' .performance-chart'); await g.hold(1.6); } else await g.click(lab + ' button[data-metric=hs]', {after: 1.2});
      g.mark(); await g.hide(); await g.scroll('.arena-maps', {sec: 1.2}); await g.cam('.arena-maps', {sec: 1.3}); await g.hold(3.6);
      if (g.phone) { await g.scroll('.arena-table'); await g.hold(2); }
    }
  },
  steam: {
    before: open('steam', '.cs-demo'),
    async film(g) {
      g.mark(); await g.cam('.cs-identity | .cs-track', {sec: 1.4}); await g.hold(1); await g.cam('.cs-identity | .cs-track', {sec: 1.2, ax: 1, z: g.phone ? 1 : 1.7}); await g.hold(1.8);
      g.mark(); await g.scroll(steamLab + ' .performance-chart', {sec: 1.3}); await g.cam(steamLab + ' .performance-chart', {sec: 1.3}); await g.hold(.9);
      await g.drag(steamLab + ' input[type=range]', .5, 1.6); await g.hold(.4); await g.drag(steamLab + ' input[type=range]', 1, 1.2, .5); await g.hold(.3);
      g.mark(); await g.cam(null, {sec: .9}); if (g.phone) { await g.scroll('[data-open-demo]', {top: 330}); await g.hold(1.1); } await g.click('[data-open-demo]', {after: 1, sec: 1}); await g.cam('.cs-demo[open]', {sec: 1.2}); await g.hold(2);
      g.mark(); await g.hide(); await g.scroll('.cs-demo[open] .demo-notes', {sec: 1}); await g.cam('.cs-demo[open] .demo-notes', {sec: 1.2, left: 1, z: g.phone ? 1 : 1.6}); await g.hold(2.4); if (g.phone) await g.scroll('.cs-demo[open] .mistake-review'); await g.cam('.cs-demo[open] .mistake-review', {sec: 1.2, max: 1.5}); await g.hold(2.6);
    }
  },
  lineups: {
    before: open('lineups', '#radarSurface .ng-pin'),
    async film(g) {
      g.mark(); await g.hold(.4); await g.click('#mapPicker', {sec: .9}); await g.cam('#mapMenu', {sec: 1}); await g.hold(.6); await g.click('#mapMenu [data-map=mirage]', {after: .6});
      g.mark(); await g.cam(null, {sec: 1}); await g.click('#typeFilters [data-type=flash]', {after: .9}); await g.click('#typeFilters [data-type=smoke]', {after: .5}); await g.scroll('#radarViewport', {top: g.phone ? 90 : 210}); await g.cam('#radarViewport', {sec: 1.2, fit: g.phone ? 1 : 1.25}); await g.hold(.9);
      await g.click('#radarSurface .ng-pin:has(b)', {after: 1.2, sec: .9}); await g.click('#radarSurface [data-pick]', {after: .2, sec: .8});
      g.mark(); await g.hide(); if (g.phone) await g.scroll('#nadeCards'); if (!g.phone) await g.cam('#nadeCards .ng-video', {sec: 1.3, fit: 1, max: 3.4}); await g.hold(6.4);
      g.mark(); await g.cam(null, {sec: 1.1}); await g.hold(.6); await g.click(g.phone ? '#nadeCards [data-all]' : '.ng-all', {after: .3}); await g.scroll(0, {sec: .8}); await g.hold(.9); await g.click('#moreFilters', {after: .4});
      await g.click('#proTeam', {set: 'FURIA', after: 2.2});
    }
  },
  tactics: {
    before: open('tactics', '.tc-player'),
    async film(g) {
      const view = {sec: 1.2, fit: 1, max: g.phone ? 1 : 1.3};
      g.mark(); await g.hold(.4); if (g.phone) { await g.scroll('.tc-list', {sec: 1}); await g.hold(1.1); await g.slide('.tc-list', '.tc-list [data-tactic]:nth-of-type(4)'); await g.hold(.9); } else { await g.cam('.tc-list', {sec: 1.1, max: 1.7}); await g.hold(.7); }
      await g.click('.tc-list [data-tactic]:nth-of-type(4)', {after: .3}); if (g.phone) { await g.hold(.9); await g.scroll('.tc-stage', {sec: .8}); await g.hold(.9); } else { await g.cam('.tc-play', view); await g.hold(.9); } if (g.phone) { await g.scroll('[data-speed]', {top: 372, sec: .6}); await g.hold(.7); } await g.click('[data-speed]', {after: 2.6});
      g.mark(); await g.cam('.tc-stage', view); if (g.phone) { await g.scroll('.tc-player[data-player="1"]', {top: 260, sec: .7}); await g.hold(.8); } await g.click('.tc-player[data-player="1"] circle', {after: .5, sec: .9}); await g.hide(); await g.hold(2.8); await g.click('.tc-player[data-player="1"] circle', {after: .1, sec: .5});
      g.mark(); await g.cam(null, {sec: 1}); await g.scroll('.tc-nades', {sec: 1}); await g.hold(1); await g.click('.tc-nades li:nth-child(' + (g.phone ? 3 : 6) + ') [data-nade]', {after: .9, sec: .9}); await g.hide(); if (g.phone) await g.scroll('.tc-stage', {sec: .8}); await g.cam('.tc-stage', view); await g.hold(4.6);
      g.mark(); await g.cam(null, {sec: 1}); await g.scroll('.tc-nades', {sec: 1}); await g.hold(1); await g.click('.tc-learn', {after: .8}); await g.hide(); if (g.phone) await g.scroll('#nadeCards'); await g.cam('#nadeCards .ng-video', {sec: 1.2, fit: 1, max: 3.4}); await g.hold(4.4);
    }
  },
  training: {
    before: open('training', '.tr-servers article'),
    async film(g) {
      const plan = '.tr-left .tc-panel';
      g.mark(); if (g.phone) await g.scroll('.tr-topics'); await g.cam('.tr-topics', {sec: 1.3}); await g.hold(1.2); await g.point('[data-topic=flash]', {ax: .72, sec: .8}); await g.hold(1.6);
      g.mark(); await g.click('[data-topic=entry]', {after: .4}); if (g.phone) await g.scroll(plan); await g.cam(plan, {sec: 1.2}); await g.hold(2.4);
      g.mark(); await g.cam(null, {sec: 1}); await g.scroll(g.phone ? '.tr [data-result]' : '.tr-left', {top: g.phone ? 200 : 90, sec: 1}); await g.hold(1.1); await g.click('[data-timer]', {after: 2}); await g.click('.tr [data-result]', {after: .1}); await g.type('14'); await g.hold(.3); await g.click('[data-finish]', {after: 1.1});
      g.mark(); await g.scroll('[data-open-step=throws]', {top: g.phone ? 240 : 260, sec: .8}); await g.hold(.9); await g.click('[data-open-step=throws]', {after: .5}); await g.scroll('.tr-throws', {top: g.phone ? 150 : 250}); await g.hold(.4); await g.cam('.tr-throws', {sec: 1.1, max: 1.7}); await g.hold(1); await g.click('[data-learned]', {after: .5}); await g.click('.tr-throws li:nth-child(2) [data-learned]', {after: 1.3});
    }
  },
  servers: {
    before: open('servers', '.server-row'),
    async film(g) {
      const near = '.server-row [data-edit]@0 | .server-row .sv-actions@2';
      g.mark(); await g.hold(.3); await g.cam('.sv-modes | .server-row@1', {sec: 1.2}); if (g.phone) { await g.slide('.sv-modes', '[data-mode=retake]'); await g.hold(.9); } await g.click('[data-mode=retake]', {after: .7, sec: .9}); if (g.phone) { await g.slide('.sv-modes', '[data-mode=dm]'); await g.hold(.9); } await g.click('[data-mode=dm]', {after: .8});
      g.mark(); await g.hide(); await g.scroll('.server-row', {sec: 1}); await g.cam('.server-row@0 | .server-row@' + (g.phone ? 2 : 5), {sec: 1.2}); await g.hold(3.2);
      g.mark(); await g.cam(g.phone ? null : near, {sec: 1, fit: .8}); await g.hold(g.phone ? 1 : .5); await g.click('.server-row [data-edit]', {after: .4}); await g.type('9'); await g.hold(.4); await g.click('.sv-ping button', {after: 1.6});
      g.mark(); await g.click('.server-row [data-save]', {after: .6}); await g.click('.server-row [data-copy]', {after: .7}); await g.point('.server-row a', {sec: .7}); await g.hold(1.6);
    }
  },
  configs: {
    before: open('configs', '#configTeamsGrid [data-config-team]'),
    async film(g) {
      g.mark(); await g.hold(.8); await g.cam('#configTeamsGrid [data-config-team]@0 | #configTeamsGrid [data-config-team]@' + (g.phone ? 3 : 9), {sec: 1.2}); await g.hold(g.phone ? 1 : .4); if (g.phone) { await g.scroll('#configTeamsGrid [data-config-team=Spirit]', {top: 220, sec: .8}); await g.hold(.9); } await g.click('#configTeamsGrid [data-config-team=Spirit]', {after: .4}); await g.cam(null, {sec: .8}); if (g.phone) await g.scroll('#configPlayersGrid [data-config-player=donk]', {top: 150, sec: .9}); await g.hold(g.phone ? 1.1 : .5); await g.click('#configPlayersGrid [data-config-player=donk]', {after: .3});
      g.mark(); await g.scroll('.pc-aim', {top: g.phone ? 90 : 170, sec: 1}); await g.cam('.pc-stage', {sec: 1.3, max: 1.9}); await g.hold(.8); await g.click('.pc-stage [data-bg=dust2]', {after: .7}); await g.click('.pc-stage [data-zoom="4"]', {after: 1.2});
      g.mark(); await g.hide(); await g.scroll('.pc-stats', {sec: 1.1}); await g.cam('.pc-stats', {sec: 1.2, max: 1.5}); await g.hold(3);
      g.mark(); await g.cam(null, {sec: 1}); await g.scroll(g.phone ? '.pc-code' : 0, {sec: 1, top: 200}); await g.hold(.9); await g.click('[data-copy-crosshair]', {after: .9}); if (g.phone) { await g.scroll('.pc-actions', {top: 200}); await g.hold(.8); } await g.point('.pc-actions a', {sec: .8}); await g.hold(1.2);
    }
  },
  esports: {
    async before(g) {
      await open('esports', '#esportsTab [data-view]')(g);
      // Fetch every list once, so nothing is still loading while the camera runs.
      await g.say(() => Promise.all(['matches/upcoming', 'matches/past', 'tournaments/running'].map(p => fetch('/api/esports/' + p + '?page=1')))
        .then(async r => { const first = (await r[2].clone().json()).data[0]; return first && fetch('/api/esports/tournament/' + first.id + '/brackets'); }).then(() => 0));
      await g.say(() => document.querySelector('#esportsTab [data-view=upcoming]').click()); await g.ready('.esports-grid .esports-card');
    },
    async film(g) {
      const cards = '.esports-grid .esports-card';
      g.mark(); await g.hold(.9); await g.scroll(cards, {sec: 1.2}); await g.cam(cards + '@0' + (g.phone ? '' : ' | ' + cards + '@1'), {sec: 1.3}); await g.hold(2.8);
      g.mark(); await g.click(cards + ' [data-follow]', {after: 1.8});
      g.mark(); await g.hide(); await g.cam(null, {sec: 1}); await g.scroll('.esports-nav', {sec: .8}); await g.hold(.9); await g.click('[data-view=past]', {after: .7}); if (g.phone) await g.scroll('[data-hide]', {top: 100}); await g.hold(.8); await g.click('[data-hide]', {after: 2});
      g.mark(); await g.click('[data-hide]', {after: .1, sec: .3}); if (g.phone) { await g.scroll('.esports-nav'); await g.hold(.8); } await g.click('[data-view=tournaments]', {after: .8}); await g.scroll(cards, {sec: .8}); await g.hold(.8); await g.click(cards + ' [data-tournament]', {after: .9}); await g.hide(); await g.ready('.esports-bracket'); await g.scroll('.esports-bracket', {sec: 1}); await g.hold(3.2);
    }
  }
};
