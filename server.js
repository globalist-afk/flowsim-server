// ==============================================
// FlowSim WebSocket Server
// ==============================================
// Deploy to: Render.com, Railway.app, Heroku, or any Node.js host
// 
// Quick deploy to Render.com (free):
// 1. Push this file to a GitHub repo
// 2. Go to render.com and create a new Web Service
// 3. Connect your repo
// 4. Set Build Command: npm install
// 5. Set Start Command: node server.js
// 6. Deploy!
// ==============================================

const http = require('http');
const WebSocket = require('ws');

const PORT = process.env.PORT || 3000;

// Create HTTP server (needed for health checks)
const server = http.createServer((req, res) => {
    if (req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok', teams: Object.keys(teams).length }));
    } else {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(`
            <html>
            <head><title>FlowSim Server</title></head>
            <body style="font-family: sans-serif; padding: 2rem; background: #1a1a2e; color: white;">
                <h1>🏥 FlowSim Server</h1>
                <p>WebSocket server is running!</p>
                <p>Active teams: <strong>${Object.keys(teams).length}</strong></p>
                <p>Connect your FlowSim client to: <code>wss://${req.headers.host}</code></p>
            </body>
            </html>
        `);
    }
});

// Create WebSocket server
const wss = new WebSocket.Server({ server });

// Store teams and their state
const teams = {};

// Clean up inactive teams every 5 minutes
setInterval(() => {
    const now = Date.now();
    for (const [teamName, team] of Object.entries(teams)) {
        if (now - team.lastActivity > 30 * 60 * 1000) { // 30 minutes
            console.log(`Cleaning up inactive team: ${teamName}`);
            delete teams[teamName];
        }
    }
}, 5 * 60 * 1000);

wss.on('connection', (ws) => {
    let playerTeam = null;
    let playerId = null;

    ws.on('message', (data) => {
        try {
            const msg = JSON.parse(data);
            
            switch (msg.type) {
                case 'join':
                    handleJoin(ws, msg);
                    playerTeam = msg.team;
                    playerId = msg.playerId;
                    break;
                    
                case 'select_role':
                    handleSelectRole(ws, msg);
                    break;
                    
                case 'start_game':
                    handleStartGame(ws, msg);
                    break;
                    
                case 'action':
                    handleAction(ws, msg);
                    break;
                    
                case 'advance_step':
                    handleAdvanceStep(ws, msg);
                    break;
                    
                case 'add_patient':
                    handleAddPatient(ws, msg);
                    break;
                    
                case 'trigger_waste':
                    handleTriggerWaste(ws, msg);
                    break;
                    
                case 'end_game':
                    handleEndGame(ws, msg);
                    break;
                    
                case 'reset':
                    handleReset(ws, msg);
                    break;
                    
                case 'timer_sync':
                    handleTimerSync(ws, msg);
                    break;
            }
        } catch (e) {
            console.error('Error processing message:', e);
        }
    });

    ws.on('close', () => {
        if (playerTeam && playerId && teams[playerTeam]) {
            delete teams[playerTeam].players[playerId];
            broadcastToTeam(playerTeam, {
                type: 'player_left',
                playerId,
                players: teams[playerTeam].players
            });
        }
    });
});

function handleJoin(ws, msg) {
    const { team, playerId, playerName } = msg;
    
    // Create team if doesn't exist
    if (!teams[team]) {
        teams[team] = {
            name: team,
            facilitator: playerId,
            gameState: 'lobby',
            players: {},
            currentStep: 0,
            currentPatient: 0,
            completedPatients: 0,
            timeRemaining: 300,
            patients: [
                { name: 'Johnson, M.', status: 'active' },
                { name: 'Smith, R.', status: 'waiting' },
                { name: 'Williams, P.', status: 'waiting' }
            ],
            waste: {
                defects: 0, overproduction: 0, waiting: 0, nonUtilized: 0,
                transportation: 0, inventory: 0, motion: 0, extraProcessing: 0
            },
            activities: [],
            lastActivity: Date.now()
        };
    }
    
    // Add player
    teams[team].players[playerId] = {
        name: playerName,
        role: null,
        ws
    };
    teams[team].lastActivity = Date.now();
    
    // Send current state to joining player
    ws.send(JSON.stringify({
        type: 'joined',
        team,
        isFacilitator: teams[team].facilitator === playerId,
        state: getTeamState(team)
    }));
    
    // Notify others
    broadcastToTeam(team, {
        type: 'player_joined',
        playerId,
        playerName,
        players: getPlayersInfo(team)
    }, playerId);
}

function handleSelectRole(ws, msg) {
    const { team, playerId, role } = msg;
    if (!teams[team]) return;
    
    teams[team].players[playerId].role = role;
    teams[team].lastActivity = Date.now();
    
    broadcastToTeam(team, {
        type: 'role_selected',
        playerId,
        role,
        players: getPlayersInfo(team)
    });
}

function handleStartGame(ws, msg) {
    const { team } = msg;
    if (!teams[team]) return;
    
    teams[team].gameState = 'playing';
    teams[team].currentStep = 0;
    teams[team].currentPatient = 0;
    teams[team].completedPatients = 0;
    teams[team].timeRemaining = 300;
    teams[team].activities = [];
    teams[team].waste = {
        defects: 0, overproduction: 0, waiting: 0, nonUtilized: 0,
        transportation: 0, inventory: 0, motion: 0, extraProcessing: 0
    };
    teams[team].lastActivity = Date.now();
    
    broadcastToTeam(team, {
        type: 'game_started',
        state: getTeamState(team)
    });
}

function handleAction(ws, msg) {
    const { team, playerId, playerName, roleName, actionLabel, success, waste } = msg;
    if (!teams[team]) return;
    
    const activity = {
        player: playerName,
        role: roleName,
        action: actionLabel,
        success,
        time: Date.now()
    };
    
    teams[team].activities.unshift(activity);
    if (teams[team].activities.length > 20) teams[team].activities.pop();
    
    if (waste) {
        teams[team].waste[waste] = (teams[team].waste[waste] || 0) + 1;
    }
    if (!success) {
        teams[team].waste.defects = (teams[team].waste.defects || 0) + 1;
    }
    
    teams[team].lastActivity = Date.now();
    
    broadcastToTeam(team, {
        type: 'action_performed',
        activity,
        waste: teams[team].waste,
        activities: teams[team].activities.slice(0, 10)
    });
}

function handleAdvanceStep(ws, msg) {
    const { team } = msg;
    if (!teams[team]) return;
    
    teams[team].currentStep++;
    
    if (teams[team].currentStep >= 6) {
        // Patient complete
        teams[team].completedPatients++;
        teams[team].currentPatient++;
        teams[team].currentStep = 0;
    }
    
    teams[team].lastActivity = Date.now();
    
    broadcastToTeam(team, {
        type: 'step_advanced',
        currentStep: teams[team].currentStep,
        currentPatient: teams[team].currentPatient,
        completedPatients: teams[team].completedPatients
    });
}

function handleAddPatient(ws, msg) {
    const { team, patient } = msg;
    if (!teams[team]) return;
    
    teams[team].patients.push(patient);
    teams[team].lastActivity = Date.now();
    
    broadcastToTeam(team, {
        type: 'patient_added',
        patients: teams[team].patients
    });
}

function handleTriggerWaste(ws, msg) {
    const { team, wasteType, description } = msg;
    if (!teams[team]) return;
    
    teams[team].waste[wasteType] = (teams[team].waste[wasteType] || 0) + 1;
    
    const activity = {
        player: 'System',
        role: '',
        action: description,
        success: false,
        time: Date.now()
    };
    teams[team].activities.unshift(activity);
    teams[team].lastActivity = Date.now();
    
    broadcastToTeam(team, {
        type: 'waste_triggered',
        waste: teams[team].waste,
        activity,
        activities: teams[team].activities.slice(0, 10)
    });
}

function handleEndGame(ws, msg) {
    const { team } = msg;
    if (!teams[team]) return;
    
    teams[team].gameState = 'ended';
    teams[team].lastActivity = Date.now();
    
    broadcastToTeam(team, {
        type: 'game_ended',
        state: getTeamState(team)
    });
}

function handleReset(ws, msg) {
    const { team } = msg;
    if (!teams[team]) return;
    
    teams[team].gameState = 'lobby';
    teams[team].currentStep = 0;
    teams[team].currentPatient = 0;
    teams[team].completedPatients = 0;
    teams[team].timeRemaining = 300;
    teams[team].patients = [
        { name: 'Johnson, M.', status: 'active' },
        { name: 'Smith, R.', status: 'waiting' },
        { name: 'Williams, P.', status: 'waiting' }
    ];
    teams[team].waste = {
        defects: 0, overproduction: 0, waiting: 0, nonUtilized: 0,
        transportation: 0, inventory: 0, motion: 0, extraProcessing: 0
    };
    teams[team].activities = [];
    teams[team].lastActivity = Date.now();
    
    broadcastToTeam(team, {
        type: 'game_reset',
        state: getTeamState(team)
    });
}

function handleTimerSync(ws, msg) {
    const { team, timeRemaining } = msg;
    if (!teams[team]) return;
    
    teams[team].timeRemaining = timeRemaining;
    
    broadcastToTeam(team, {
        type: 'timer_update',
        timeRemaining
    });
}

function getTeamState(team) {
    const t = teams[team];
    return {
        gameState: t.gameState,
        players: getPlayersInfo(team),
        currentStep: t.currentStep,
        currentPatient: t.currentPatient,
        completedPatients: t.completedPatients,
        timeRemaining: t.timeRemaining,
        patients: t.patients,
        waste: t.waste,
        activities: t.activities.slice(0, 10),
        facilitator: t.facilitator
    };
}

function getPlayersInfo(team) {
    const players = {};
    for (const [id, p] of Object.entries(teams[team].players)) {
        players[id] = { name: p.name, role: p.role };
    }
    return players;
}

function broadcastToTeam(team, message, excludeId = null) {
    if (!teams[team]) return;
    
    const data = JSON.stringify(message);
    for (const [id, player] of Object.entries(teams[team].players)) {
        if (id !== excludeId && player.ws && player.ws.readyState === WebSocket.OPEN) {
            player.ws.send(data);
        }
    }
}

server.listen(PORT, () => {
    console.log(`🏥 FlowSim server running on port ${PORT}`);
});
