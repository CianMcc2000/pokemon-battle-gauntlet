const express = require('express');
const path = require('path');
const { BattleStream, getPlayerStreams, Teams, Dex } = require('pokemon-showdown');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const sessions = {};

const ALL_TYPES = [
	'Bug', 'Dark', 'Dragon', 'Electric', 'Fairy', 'Fighting',
	'Fire', 'Flying', 'Ghost', 'Grass', 'Ground', 'Ice',
	'Normal', 'Poison', 'Psychic', 'Rock', 'Steel', 'Water',
];

// Round config: CPU teams scale by minimum average BST
const ROUND_CONFIG = [
	{ label: 'Novice Trainer',  minAvgBST: 0,   maxAttempts: 1  },
	{ label: 'Skilled Trainer', minAvgBST: 470,  maxAttempts: 30 },
	{ label: 'Expert Trainer',  minAvgBST: 500,  maxAttempts: 40 },
	{ label: 'Elite Trainer',   minAvgBST: 530,  maxAttempts: 50 },
	{ label: 'Champion',        minAvgBST: 560,  maxAttempts: 80 },
];

function getTeamAvgBST(team) {
	return team.reduce((sum, p) => {
		const s = Dex.species.get(p.species);
		return sum + Object.values(s.baseStats).reduce((a, b) => a + b, 0);
	}, 0) / team.length;
}

// Generate a CPU team that meets a minimum BST threshold
function generateCpuTeam(minAvgBST, maxAttempts) {
	let bestTeam = null;
	let bestBST = 0;
	for (let i = 0; i < maxAttempts; i++) {
		const team = Teams.generate('gen9randombattle');
		const avg = getTeamAvgBST(team);
		if (avg >= minAvgBST) return team;
		if (avg > bestBST) { bestBST = avg; bestTeam = team; }
	}
	return bestTeam;
}

// Type effectiveness chart for smarter AI
const TYPE_CHART = {};
for (const type of Dex.types.all()) {
	if (type.exists && !type.isNonstandard) {
		TYPE_CHART[type.name] = type.damageTaken || {};
	}
}

function getEffectiveness(moveType, defenderTypes) {
	let mult = 1;
	for (const defType of defenderTypes) {
		const chart = TYPE_CHART[defType];
		if (!chart) continue;
		const val = chart[moveType];
		if (val === 1) mult *= 2;       // super effective
		else if (val === 2) mult *= 0.5; // not very effective
		else if (val === 3) mult *= 0;   // immune
	}
	return mult;
}

// CPU AI with real difficulty scaling
function cpuChoose(request, difficulty = 0, oppTypes = []) {
	if (request.wait) return null;

	if (request.forceSwitch) {
		const pokemon = request.side.pokemon;
		const chosen = [];
		const choices = request.forceSwitch.map((mustSwitch, i) => {
			if (!mustSwitch) return 'pass';
			const canSwitch = [];
			for (let j = 1; j <= 6; j++) {
				if (pokemon[j - 1] && j > request.forceSwitch.length &&
					!chosen.includes(j) && !pokemon[j - 1].condition.endsWith(' fnt')) {
					canSwitch.push(j);
				}
			}
			if (!canSwitch.length) return 'pass';

			if (difficulty >= 2) {
				// Pick healthiest
				let best = canSwitch[0];
				let bestHp = 0;
				for (const j of canSwitch) {
					const cond = pokemon[j - 1].condition;
					const hp = cond.includes('/') ? parseInt(cond.split('/')[0]) / parseInt(cond.split('/')[1]) : 0;
					if (hp > bestHp) { bestHp = hp; best = j; }
				}
				chosen.push(best);
				return `switch ${best}`;
			}
			const pick = canSwitch[Math.floor(Math.random() * canSwitch.length)];
			chosen.push(pick);
			return `switch ${pick}`;
		});
		return choices.join(', ');
	}

	if (request.teamPreview) return 'default';

	if (request.active) {
		const active = request.active[0];
		const pokemon = request.side.pokemon;
		const moves = active.moves || [];
		const available = [];
		for (let i = 0; i < moves.length; i++) {
			if (!moves[i].disabled) available.push(i + 1);
		}

		if (difficulty >= 1 && available.length > 1) {
			// Score each move based on power and type effectiveness
			const scored = available.map(idx => {
				const moveId = moves[idx - 1].id || moves[idx - 1].move;
				const moveData = Dex.moves.get(moveId);
				let score = moveData.basePower || 0;

				// Type effectiveness scoring (if we know opponent types)
				if (oppTypes.length && score > 0) {
					const eff = getEffectiveness(moveData.type, oppTypes);
					score *= eff;
				}

				// STAB bonus estimation
				if (score > 0 && moveData.type) {
					// We don't know our own types easily, but power * effectiveness is enough
				}

				// Status moves get a base score
				if (moveData.category === 'Status') {
					score = 40; // Moderate priority for status moves
					if (difficulty < 3) score = 60; // Lower difficulty uses status more
				}

				return { idx, score, power: moveData.basePower || 0 };
			});

			scored.sort((a, b) => b.score - a.score);

			// Higher difficulty = more likely to pick the best move
			const bestMoveChance = [0.4, 0.5, 0.65, 0.8, 0.95][difficulty] || 0.5;
			if (Math.random() < bestMoveChance && scored[0].score > 0) {
				return `move ${scored[0].idx}`;
			}
			// Otherwise pick randomly from top half
			const topHalf = scored.slice(0, Math.ceil(scored.length / 2));
			const pick = topHalf[Math.floor(Math.random() * topHalf.length)];
			return `move ${pick.idx}`;
		}

		// Low HP switching for difficulty 2+
		if (difficulty >= 2 && available.length) {
			const activePoke = pokemon.find(p => p.active);
			if (activePoke) {
				const cond = activePoke.condition;
				if (cond.includes('/')) {
					const [cur, max] = cond.split(' ')[0].split('/').map(Number);
					const switchChance = difficulty >= 4 ? 0.6 : 0.35;
					if (cur / max < 0.25 && !active.trapped && Math.random() < switchChance) {
						const canSwitch = [];
						for (let j = 1; j <= 6; j++) {
							if (pokemon[j - 1] && !pokemon[j - 1].active && !pokemon[j - 1].condition.endsWith(' fnt')) {
								canSwitch.push(j);
							}
						}
						if (canSwitch.length) {
							return `switch ${canSwitch[Math.floor(Math.random() * canSwitch.length)]}`;
						}
					}
				}
			}
		}

		if (available.length) {
			return `move ${available[Math.floor(Math.random() * available.length)]}`;
		}

		for (let j = 1; j <= 6; j++) {
			if (pokemon[j - 1] && !pokemon[j - 1].active && !pokemon[j - 1].condition.endsWith(' fnt')) {
				return `switch ${j}`;
			}
		}
		return 'move 1';
	}

	return 'default';
}

// Generate a monotype team for a specific type
function generateMonotypeTeam(targetType, maxAttempts = 200) {
	for (let i = 0; i < maxAttempts; i++) {
		const team = Teams.generate('gen9monotyperandombattle');
		const species = team.map(p => Dex.species.get(p.species));
		const common = ALL_TYPES.filter(t => species.every(s => s.types.includes(t)));
		if (common.includes(targetType)) return team;
	}
	return Teams.generate('gen9monotyperandombattle');
}

function getTypeChoices() {
	const shuffled = [...ALL_TYPES].sort(() => Math.random() - 0.5);
	return shuffled.slice(0, 4);
}

// ==================
// API Routes
// ==================

app.post('/api/session/start', (req, res) => {
	const sessionId = Date.now().toString();
	sessions[sessionId] = {
		typeChoices: getTypeChoices(),
		chosenType: null,
		playerTeam: null,
		playerTeamPacked: null,
		currentRound: 0,
		wins: 0,
		losses: 0,
		currentBattleId: null,
	};
	res.json({ sessionId, typeChoices: sessions[sessionId].typeChoices });
});

app.post('/api/session/:id/choose-type', (req, res) => {
	const session = sessions[req.params.id];
	if (!session) return res.status(404).json({ error: 'Session not found' });
	const { type } = req.body;
	if (!ALL_TYPES.includes(type)) return res.status(400).json({ error: 'Invalid type' });

	session.chosenType = type;
	session.playerTeam = generateMonotypeTeam(type);
	session.playerTeamPacked = Teams.pack(session.playerTeam);

	const teamPreview = session.playerTeam.map(p => {
		const species = Dex.species.get(p.species);
		return {
			name: p.species,
			types: species.types,
			ability: p.ability,
			item: p.item,
			moves: p.moves,
			baseStats: species.baseStats,
		};
	});
	res.json({ type, team: teamPreview });
});

app.post('/api/session/:id/battle', (req, res) => {
	const session = sessions[req.params.id];
	if (!session) return res.status(404).json({ error: 'Session not found' });
	if (!session.playerTeam) return res.status(400).json({ error: 'Choose a type first' });
	if (session.currentRound >= 5) return res.status(400).json({ error: 'Gauntlet complete' });

	const round = session.currentRound;
	const config = ROUND_CONFIG[round];
	const battleId = Date.now().toString();
	const difficulty = round;

	const stream = new BattleStream();
	const streams = getPlayerStreams(stream);

	// Track opponent's active pokemon types for AI
	let oppActiveTypes = [];

	const battle = {
		streams,
		logs: [],
		p1Request: null,
		p2Request: null,
		gameOver: false,
		winner: null,
		difficulty,
	};

	session.currentBattleId = battleId;
	sessions[`battle_${battleId}`] = battle;

	(async () => {
		for await (const chunk of streams.omniscient) {
			battle.logs.push(chunk);
			// Track p1's active pokemon types for CPU AI
			const lines = chunk.split('\n');
			for (const line of lines) {
				if (line.startsWith('|switch|p1a:') || line.startsWith('|drag|p1a:')) {
					const parts = line.slice(1).split('|');
					const details = parts[2] || '';
					const speciesName = details.split(',')[0].trim();
					const species = Dex.species.get(speciesName);
					if (species.exists) oppActiveTypes = species.types;
				}
			}
		}
	})();

	(async () => {
		for await (const chunk of streams.p1) {
			const lines = chunk.split('\n');
			for (const line of lines) {
				if (line.startsWith('|request|')) {
					const json = line.slice(9);
					if (json) battle.p1Request = JSON.parse(json);
				}
			}
		}
	})();

	(async () => {
		for await (const chunk of streams.p2) {
			const lines = chunk.split('\n');
			for (const line of lines) {
				if (line.startsWith('|request|')) {
					const json = line.slice(9);
					if (json) {
						const request = JSON.parse(json);
						battle.p2Request = request;
						setTimeout(() => {
							const choice = cpuChoose(request, difficulty, oppActiveTypes);
							if (choice && !battle.gameOver) {
								try { streams.p2.write(choice); } catch (e) {}
							}
						}, 300);
					}
				}
				if (line.startsWith('|win|')) {
					battle.gameOver = true;
					battle.winner = line.slice(5);
				}
				if (line === '|tie') {
					battle.gameOver = true;
					battle.winner = 'tie';
				}
			}
		}
	})();

	// Generate CPU team with BST scaling
	const cpuTeam = generateCpuTeam(config.minAvgBST, config.maxAttempts);
	const cpuAvgBST = Math.round(getTeamAvgBST(cpuTeam));

	streams.omniscient.write(`>start {"formatid":"gen9customgame"}`);
	streams.omniscient.write(`>player p1 {"name":"Player","team":"${session.playerTeamPacked}"}`);
	streams.omniscient.write(`>player p2 {"name":"${config.label}","team":"${Teams.pack(cpuTeam)}"}`);

	setTimeout(() => {
		res.json({
			battleId,
			round: round + 1,
			totalRounds: 5,
			opponentName: config.label,
			difficulty: difficulty + 1,
			cpuAvgBST,
		});
	}, 500);
});

app.post('/api/session/:id/round-result', (req, res) => {
	const session = sessions[req.params.id];
	if (!session) return res.status(404).json({ error: 'Session not found' });
	const battle = sessions[`battle_${session.currentBattleId}`];
	if (!battle) return res.status(404).json({ error: 'Battle not found' });

	const won = battle.winner === 'Player';
	if (won) session.wins++; else session.losses++;
	session.currentRound++;
	delete sessions[`battle_${session.currentBattleId}`];
	session.currentBattleId = null;

	res.json({
		won,
		wins: session.wins,
		losses: session.losses,
		currentRound: session.currentRound,
		gauntletComplete: session.currentRound >= 5,
	});
});

app.get('/api/battle/:id/state', (req, res) => {
	const battle = sessions[`battle_${req.params.id}`];
	if (!battle) return res.status(404).json({ error: 'Battle not found' });
	const logs = battle.logs.splice(0);
	res.json({ logs, request: battle.p1Request, gameOver: battle.gameOver, winner: battle.winner });
});

app.post('/api/battle/:id/choose', (req, res) => {
	const battle = sessions[`battle_${req.params.id}`];
	if (!battle) return res.status(404).json({ error: 'Battle not found' });
	try {
		battle.streams.p1.write(req.body.choice);
		setTimeout(() => {
			const logs = battle.logs.splice(0);
			res.json({ logs, request: battle.p1Request, gameOver: battle.gameOver, winner: battle.winner });
		}, 600);
	} catch (e) {
		res.status(400).json({ error: e.message });
	}
});

app.post('/api/pokemon', (req, res) => {
	const { names } = req.body;
	if (!names || !Array.isArray(names)) return res.status(400).json({ error: 'names array required' });
	const pokemon = {};
	for (const name of names) {
		const species = Dex.species.get(name);
		if (species.exists) {
			pokemon[name] = { name: species.name, types: species.types, baseStats: species.baseStats,
				abilities: Object.values(species.abilities).filter(Boolean), weightkg: species.weightkg };
		}
	}
	res.json(pokemon);
});

app.post('/api/moves', (req, res) => {
	const { moveIds } = req.body;
	if (!moveIds || !Array.isArray(moveIds)) return res.status(400).json({ error: 'moveIds array required' });
	const moves = {};
	for (const id of moveIds) {
		const move = Dex.moves.get(id);
		if (move.exists) {
			moves[id] = { name: move.name, type: move.type, basePower: move.basePower, accuracy: move.accuracy,
				category: move.category, pp: move.pp, desc: move.shortDesc || move.desc, priority: move.priority };
		}
	}
	res.json(moves);
});

const PORT = 3000;
app.listen(PORT, () => console.log(`Pokemon Battle Simulator running at http://localhost:${PORT}`));
