// node --test src/utils/searchMatch.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matcher, rankTitles, rankChannels } from './searchMatch.js';

const finds = (query, ...names) => assert.equal(matcher(query)(...names), true, `"${query}" should find ${names.join(' / ')}`);
const misses = (query, ...names) => assert.equal(matcher(query)(...names), false, `"${query}" should not find ${names.join(' / ')}`);

test('punctuation, accents and spacing do not count', () => {
    finds('spiderman', '4K: Spider-Man: No Way Home (2021)');
    finds('spider man', 'Spider-Man (2002)');
    finds('spider-man', 'Spider Man (2002)');
    finds('spider-man', 'Spiderman (2002)');
    finds('spider man', 'Spiderman (2002)');
    finds('xmen', 'X-Men (2000)');
    finds('x men', 'X-Men (2000)');
    finds('walle', 'WALL·E (2008)');
    finds('wall-e', 'WALL·E (2008)');
    finds('mash', 'M*A*S*H (1970)');
    finds('oceans eleven', "Ocean's Eleven (2001)");
    finds("ocean's eleven", 'Ocean’s Eleven (2001)');
    finds('fast and furious', 'Fast & Furious (2009)');
    finds('fast & furious', 'Fast and Furious (2009)');
    finds('avengers: endgame', 'Avengers Endgame (2019)');
    finds('pokemon', 'Pokémon');
    finds('мстители', 'Мстители: Финал');
});

test('words match in any order, partly typed, and across the names given', () => {
    finds('home spiderman', 'Spider-Man: Homecoming');
    finds('spider m', 'Spider-Man');
    finds('news fox', 'US: FOX News HD');
    finds('skysports uk', 'Sky Sports 1', 'UK');
    finds('sport 1', 'SkySport1 HD');
    finds('espn 2', 'ESPN2');
});

test('what does not fit is left out', () => {
    misses('spiderman', 'Iron Man');
    misses('spiderman', 'Spider (2002)');
    misses('her', 'He Ran');
    misses('m*a*s*h', 'My Animal Saves Home');
    misses('a&e', 'An Early Anderson');
    finds('a&e', 'US: A&E HD');
    misses('???', 'Anything');
    finds('???', 'What???');
    finds('', 'Anything');
});

const order = (query, items) => rankTitles(items, query).map((x) => x.name);

test('best titles first, then newest, then highest rated', () => {
    assert.deepEqual(order('spiderman', [
        { name: 'The Amazing Spider-Man (2012)' },
        { name: 'Spider-Man: Homecoming (2017)' },
        { name: '4K: Spider-Man (2002)' },
        { name: 'Spider-Man: No Way Home', year: 2021 },
    ]), ['4K: Spider-Man (2002)', 'Spider-Man: No Way Home', 'Spider-Man: Homecoming (2017)', 'The Amazing Spider-Man (2012)']);
    assert.deepEqual(order('star', [{ name: 'Stargate (2020)' }, { name: 'A Star Is Born (2018)' }, { name: 'Star Wars (1977)' }]),
        ['Star Wars (1977)', 'Stargate (2020)', 'A Star Is Born (2018)']);
    assert.deepEqual(order('batman', [{ name: 'Batman Begins (2005)' }, { name: 'The Batman (2022)' }]), ['The Batman (2022)', 'Batman Begins (2005)']);
    assert.deepEqual(order('dune 2021', [{ name: 'Dune (1984)' }, { name: 'Dune', year: 2021 }])[0], 'Dune');
    assert.deepEqual(order('dune', [{ name: 'Dune A (2021)', rating: 5 }, { name: 'Dune B (2021)', rating: 8 }]), ['Dune B (2021)', 'Dune A (2021)']);
    assert.deepEqual(order('alien', [{ name: 'A Lien (2023)' }, { name: 'Alien (1979)' }]), ['Alien (1979)', 'A Lien (2023)']);
    // A server's own match under another name is kept, last
    assert.deepEqual(order('spirited', [{ name: 'Sen to Chihiro (2001)' }, { name: 'Spirited Away (2001)' }]), ['Spirited Away (2001)', 'Sen to Chihiro (2001)']);
});

test('channels: name before category, else the playlist order', () => {
    const channels = [{ name: 'TNT', group: 'ESPN pack' }, { name: 'US: ESPN 2' }, { name: 'ESPN News' }, { name: 'ESPN' }, { name: 'ESPN Deportes' }];
    assert.deepEqual(rankChannels(channels, 'espn').map((c) => c.name), ['ESPN', 'US: ESPN 2', 'ESPN News', 'ESPN Deportes', 'TNT']);
    const tsn = [{ name: 'TSN+ 50: NO EVENT' }, { name: 'CA: TSN 5 Alternate' }, { name: 'CA: TSN 5' }];
    assert.deepEqual(rankChannels(tsn, 'tsn 5').map((c) => c.name), ['CA: TSN 5', 'CA: TSN 5 Alternate', 'TSN+ 50: NO EVENT']);
});
