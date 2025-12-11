import { useState, useEffect, useRef } from "react";
import { Chess } from "chess.js";
import { Chessboard } from "react-chessboard";
import io from "socket.io-client"; 
import "./styles/App.css";

// REPLACE THIS with your specific IP Address!
const SOCKET_URL = "http://localhost:3001"; 

const socket = io.connect(SOCKET_URL);

// --- CUSTOM DROPDOWN ---
const CustomDropdown = ({ options, selected, onChange }) => {
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef(null);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  return (
    <div className="custom-dropdown" ref={dropdownRef}>
      <div className="dropdown-trigger" onClick={() => setIsOpen(!isOpen)}>
        <span style={{flex: 1}}>{selected}</span>
        <span className="arrow">{isOpen ? "▲" : "▼"}</span>
      </div>
      {isOpen && (
        <div className="dropdown-menu">
          {options.map((option) => (
            <div 
              key={option.label} 
              className="dropdown-option"
              onClick={() => { onChange(option); setIsOpen(false); }}
            >
              {option.label}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default function App() {
  const [game, setGame] = useState(new Chess());
  const [gameStatus, setGameStatus] = useState("start");
  const [boardOrientation, setBoardOrientation] = useState("white");
  const [moveHistory, setMoveHistory] = useState([]);
  
  const [gameMode, setGameMode] = useState("ai"); 
  const [difficulty, setDifficulty] = useState({ label: "Beginner (800 ELO)", depth: 1, skill: 1 }); 

  // Online State
  const [roomID, setRoomID] = useState("");
  const [onlineColor, setOnlineColor] = useState(null);
  const [statusMsg, setStatusMsg] = useState("");
  const [showDrawModal, setShowDrawModal] = useState(false);
  
  // Game Over
  const [gameOverTitle, setGameOverTitle] = useState("");
  const [gameOverReason, setGameOverReason] = useState("");

  const [capturedPieces, setCapturedPieces] = useState({ w: [], b: [] });

  const engine = useRef(null);
  const gameRef = useRef(game); 
  const engineTask = useRef("idle"); 
  
  const messagesEndRef = useRef(null);
  const [engineStatus, setEngineStatus] = useState("Initializing..."); 

  useEffect(() => { gameRef.current = game; }, [game]);

  const scrollToBottom = () => { messagesEndRef.current?.scrollIntoView({ behavior: "smooth" }); };
  useEffect(() => { scrollToBottom(); }, [moveHistory]);

  // --- ELO SETTINGS (No Time Limits) ---
  const difficulties = [
    // Beginner: Instant, very shallow
    { label: "Beginner (800 ELO)", depth: 1, skill: 1 },
    
    // Intermediate: Quick but checks tactics
    { label: "Intermediate (1200 ELO)", depth: 6, skill: 6 },
    
    // Advanced: Solid depth, plays like a strong club player
    { label: "Advanced (1800 ELO)", depth: 12, skill: 12 },
    
    // Grandmaster: Max skill, optimized depth. 
    // Depth 18 is usually >2800 ELO. 
    { label: "Grandmaster (3200+)", depth: 18, skill: 20 },
  ];

  // --- GAME OVER LOGIC ---
  useEffect(() => {
    if (game.isGameOver()) {
        setGameStatus("ended");
        if (game.isCheckmate()) {
            const winner = game.turn() === 'w' ? "Black" : "White";
            const amIWinner = (gameMode === "ai" && winner === (boardOrientation === 'white' ? 'White' : 'Black')) ||
                              (gameMode === "online" && winner === onlineColor);
            setGameOverTitle(amIWinner ? "VICTORY 🏆" : "DEFEAT 💀");
            setGameOverReason(`Checkmate! ${winner} Wins.`);
        } 
        else if (game.isDraw()) {
            setGameOverTitle("DRAW 🤝");
            setGameOverReason("Stalemate / Draw");
        }
    }
  }, [game]);

  // --- VISUALS ---
  const getCustomSquareStyles = () => {
    const history = game.history({ verbose: true });
    if (history.length === 0) return {};
    const lastMove = history[history.length - 1];
    return {
        [lastMove.from]: { backgroundColor: "rgba(236, 72, 153, 0.4)" },
        [lastMove.to]: { backgroundColor: "rgba(236, 72, 153, 0.4)" }
    };
  };

  // --- SOCKET LISTENERS ---
  useEffect(() => {
    socket.on("game_start", (data) => {
        setGame(new Chess());
        setMoveHistory([]);
        setCapturedPieces({ w: [], b: [] });
        setGameMode("online");
        setOnlineColor(data.color); 
        setBoardOrientation(data.color); 
        setGameStatus("playing");
        setStatusMsg(data.color === "white" ? "Game Started! You are White." : "Game Started! You are Black.");
    });
    socket.on("receive_move", (moveData) => {
        const gameCopy = new Chess(gameRef.current.fen());
        try {
            const move = gameCopy.move(moveData); 
            if (move) {
                setGame(gameCopy);
                trackCapture(move);
                setMoveHistory(prev => [...prev, { move: move.san, player: "Opponent", class: "normal" }]);
                setStatusMsg("Your Turn");
            }
        } catch(e) { }
    });
    socket.on("opponent_resigned", () => {
        setGameStatus("ended");
        setGameOverTitle("VICTORY 🏆");
        setGameOverReason("Opponent Resigned");
    });
    socket.on("draw_offered", () => { setShowDrawModal(true); });
    socket.on("draw_accepted", () => {
        setGameStatus("ended");
        setGameOverTitle("DRAW 🤝");
        setGameOverReason("Agreed by both players");
    });
    socket.on("draw_rejected", () => { alert("Draw Offer Declined."); });
    socket.on("room_full", () => { alert("Room is full!"); });
    socket.on("waiting_for_opponent", () => { setStatusMsg("Waiting for opponent to join..."); });
    socket.on("opponent_left", () => { 
        if(gameStatus === "playing") alert("Opponent disconnected."); 
        setGameStatus("start"); 
    });
    return () => {
        socket.off("game_start"); socket.off("receive_move"); socket.off("opponent_resigned");
        socket.off("draw_offered"); socket.off("draw_accepted"); socket.off("draw_rejected");
    };
  }, [gameStatus]);

  // --- ENGINE SETUP (OPTIMIZED) ---
  useEffect(() => {
    const initStockfish = async () => {
      try {
        const response = await fetch("https://cdnjs.cloudflare.com/ajax/libs/stockfish.js/10.0.0/stockfish.js");
        const scriptContent = await response.text();
        const blob = new Blob([scriptContent], { type: "application/javascript" });
        const workerUrl = URL.createObjectURL(blob);
        const worker = new Worker(workerUrl);
        engine.current = worker;

        worker.onmessage = (event) => {
          const line = event.data;
          if (line === "uciok") setEngineStatus("Ready");
          
          if (typeof line === "string" && line.startsWith("bestmove")) {
            const bestMoveData = line.split(" ")[1]; 
            if (engineTask.current === "playing_ai") handleAiMove(bestMoveData);
          }
        };
        
        worker.postMessage("uci");
        
        // --- SPEED OPTIMIZATIONS ---
        // Increase Hash to 64MB (Memory for positions)
        worker.postMessage("setoption name Hash value 64");
        // Use 2 Threads (Parallel calculation)
        worker.postMessage("setoption name Threads value 2");
        
      } catch (error) { setEngineStatus("Failed to Load Engine"); }
    };
    initStockfish();
    return () => { if (engine.current) engine.current.terminate(); };
  }, []); 

  const trackCapture = (move) => {
    if (move.captured) {
        setCapturedPieces(prev => {
            const newState = { ...prev };
            if (move.color === 'w') newState.w = [...newState.w, move.captured]; 
            else newState.b = [...newState.b, move.captured]; 
            return newState;
        });
    }
  };

  const calculateScore = () => {
      const values = { p: 1, n: 3, b: 3, r: 5, q: 9 };
      let whiteScore = 0; let blackScore = 0;
      capturedPieces.w.forEach(p => whiteScore += values[p]);
      capturedPieces.b.forEach(p => blackScore += values[p]);
      return whiteScore - blackScore;
  };
  const scoreDiff = calculateScore();
  const pieceIcons = {
    w: { p: "♙", n: "♘", b: "♗", r: "♖", q: "♕" }, 
    b: { p: "♟", n: "♞", b: "♝", r: "♜", q: "♛" }  
  };

  // --- AI MOVE ---
  const handleAiMove = (bestMoveLan) => {
    if (gameMode === "online") return; 
    if (bestMoveLan === "(none)") { setEngineStatus("Game Over"); return; }
    const from = bestMoveLan.substring(0, 2);
    const to = bestMoveLan.substring(2, 4);
    const promotion = bestMoveLan.length > 4 ? bestMoveLan[4] : "q";
    const gameCopy = new Chess(gameRef.current.fen());
    try {
        const move = gameCopy.move({ from, to, promotion });
        if (move) {
            setGame(gameCopy);
            trackCapture(move);
            setMoveHistory(prev => [...prev, { move: move.san, player: "AI", class: "ai-move" }]);
            engineTask.current = "idle"; 
            setEngineStatus("Your Turn");
        }
    } catch (e) {}
  };

  const triggerAiTurn = () => {
    if (gameMode === "online") return;
    setTimeout(() => {
        const currentGame = new Chess(gameRef.current.fen());
        if (currentGame.isGameOver()) return;
        engineTask.current = "playing_ai";
        setEngineStatus("AI Thinking...");
        
        // --- GRANDMASTER LOGIC ---
        engine.current.postMessage("stop");
        // Focus purely on finding the ONE best move (Faster & Stronger)
        engine.current.postMessage("setoption name MultiPV value 1"); 
        
        engine.current.postMessage(`setoption name Skill Level value ${difficulty.skill}`);
        engine.current.postMessage(`position fen ${currentGame.fen()}`);
        
        // REMOVED TIME LIMIT. It will think until it hits Depth.
        engine.current.postMessage(`go depth ${difficulty.depth}`); 
    }, 100);
  };

  function onDrop(sourceSquare, targetSquare) {
    if (gameStatus !== "playing" || game.isGameOver()) return false;
    
    if (gameMode === "online") {
        if (game.turn() === 'w' && onlineColor !== 'white') return false;
        if (game.turn() === 'b' && onlineColor !== 'black') return false;
    }
    if (gameMode === "ai") {
        if (boardOrientation === "white" && game.turn() === "b") return false;
        if (boardOrientation === "black" && game.turn() === "w") return false;
    }

    const gameCopy = new Chess(game.fen());

    try {
      const move = gameCopy.move({ from: sourceSquare, to: targetSquare, promotion: "q" });
      if (!move) return false;

      setGame(gameCopy);
      trackCapture(move);

      setMoveHistory(prev => [
        ...prev, 
        { move: move.san, player: "You", class: "normal" }
      ]);

      if (gameMode === "online") {
          socket.emit("send_move", { move: { from: sourceSquare, to: targetSquare, promotion: "q" }, room: roomID });
          setStatusMsg("Opponent's Turn");
      }

      if (gameMode === "ai") {
          setTimeout(triggerAiTurn, 500);
      }

      return true;
    } catch (error) { return false; }
  }

  // --- ACTIONS ---
  const startAiGame = (color) => {
    setGameMode("ai");
    const chosenColor = color === "random" ? (Math.random() < 0.5 ? "white" : "black") : color;
    setBoardOrientation(chosenColor);
    setGame(new Chess());
    setMoveHistory([]);
    setCapturedPieces({ w: [], b: [] });
    setGameStatus("playing");
    setEngineStatus("Ready");
    engineTask.current = "idle";
    if (chosenColor === "black") setTimeout(triggerAiTurn, 500);
  };

  const joinOnlineGame = () => {
      if (roomID.trim() !== "") {
          socket.emit("join_room", roomID);
          setGameStatus("waiting");
      }
  };

  const handleResign = () => {
      if (confirm("Are you sure you want to resign?")) {
          socket.emit("resign", roomID);
          setGameStatus("ended");
          setGameOverTitle("DEFEAT 💀");
          setGameOverReason("You Resigned");
      }
  };

  const handleOfferDraw = () => {
      socket.emit("offer_draw", roomID);
      alert("Draw offered sent to opponent.");
  };

  return (
    <div className="app-container">
      <h1 className="title">Chess Trainer Pro</h1>
      
      {gameStatus === "playing" && (
        <div style={{marginBottom: "15px", color: "#94a3b8", fontSize: "14px", letterSpacing: "1px"}}>
            {gameMode === "online" ? statusMsg : `STATUS: ${engineStatus}`}
        </div>
      )}

      {showDrawModal && (
          <div className="game-over-overlay">
            <div className="game-over-box">
              <h3 style={{color: "white"}}>Opponent offers a draw</h3>
              <div className="start-buttons">
                  <button className="btn" style={{background: "#4ade80"}} onClick={() => {
                      socket.emit("accept_draw", roomID);
                      setShowDrawModal(false);
                  }}>Accept</button>
                  <button className="btn" style={{background: "#f87171"}} onClick={() => {
                      socket.emit("reject_draw", roomID);
                      setShowDrawModal(false);
                  }}>Decline</button>
              </div>
            </div>
          </div>
      )}

      {gameStatus === "waiting" && (
          <div className="start-screen">
             <h2>Joined Room: {roomID}</h2>
             <p className="analysis-text" style={{fontSize: "16px"}}>{statusMsg}</p>
             <button className="btn btn-quit" onClick={() => setGameStatus("start")}>Cancel</button>
          </div>
      )}

      {gameStatus === "ended" && (
          <div className="game-over-overlay">
             <div className="game-over-box">
                <h1 className={`game-over-title ${
                    gameOverTitle.includes("VICTORY") ? "title-win" : 
                    gameOverTitle.includes("DEFEAT") ? "title-lose" : "title-draw"
                }`}>
                    {gameOverTitle}
                </h1>
                <p className="game-over-reason">{gameOverReason}</p>
                <button className="btn btn-white" onClick={() => setGameStatus("start")}>Main Menu</button>
             </div>
          </div>
      )}

      {gameStatus === "start" ? (
        <div className="start-screen">
          <h2 style={{marginTop: 0, color: "#ec4899"}}>Play vs AI</h2>
          <CustomDropdown options={difficulties} selected={difficulty.label} onChange={setDifficulty} />
          <div className="start-buttons">
            <button className="btn btn-white" onClick={() => startAiGame("white")}>White</button>
            <button className="btn btn-random" onClick={() => startAiGame("random")}>Random</button>
            <button className="btn btn-black" onClick={() => startAiGame("black")}>Black</button>
          </div>
          <div style={{marginTop: "30px", borderTop: "1px solid rgba(255,255,255,0.1)", paddingTop: "20px"}}>
             <h2 style={{color: "#ec4899", marginTop: 0}}>Multiplayer (Wi-Fi)</h2>
             <input className="room-input" placeholder="Enter Room Name (e.g. room1)" onChange={(e) => setRoomID(e.target.value)} />
             <button className="btn" style={{background: "#ec4899", color: "white", width: "100%", boxShadow: "0 0 15px rgba(236, 72, 153, 0.4)"}} onClick={joinOnlineGame}>Join Room</button>
          </div>
        </div>
      ) : (
        <div className="game-area">
          <div className="board-wrapper">
            <Chessboard 
              position={game.fen()} 
              onPieceDrop={onDrop}
              boardOrientation={boardOrientation}
              customDarkSquareStyle={{ backgroundColor: "#333333" }}
              customLightSquareStyle={{ backgroundColor: "#888888" }}
              arePiecesDraggable={true} 
              customSquareStyles={getCustomSquareStyles()}
            />
          </div>

          <div className="history-sidebar">
            <div className="captured-area">
                <div className="captured-row">
                    <span className="player-label">White</span>
                    <div className="pieces-list piece-b">{capturedPieces.w.map((p, i) => <span key={i}>{pieceIcons['b'][p]}</span>)}</div>
                    {scoreDiff > 0 && <span className="score-diff winning">+{scoreDiff}</span>}
                </div>
                <div className="captured-row">
                    <span className="player-label">Black</span>
                    <div className="pieces-list piece-w">{capturedPieces.b.map((p, i) => <span key={i}>{pieceIcons['w'][p]}</span>)}</div>
                    {scoreDiff < 0 && <span className="score-diff winning">+{Math.abs(scoreDiff)}</span>}
                </div>
            </div>

            <h3 className="history-title">History</h3>
            <div className="history-list">
              {moveHistory.map((item, index) => (
                <div key={index} className={`history-item ${item.class}`}>
                  <div className="move-header">
                    <span style={{ color: item.player === "AI" ? "#94a3b8" : "white" }}>
                      {index + 1}. {item.player} ({item.move})
                    </span>
                  </div>
                </div>
              ))}
              <div ref={messagesEndRef} />
            </div>
            
            {gameMode === "online" ? (
                <div className="action-buttons-container">
                    <button className="btn btn-resign" onClick={handleResign}><span>🏳️</span> Resign</button>
                    <button className="btn btn-draw" onClick={handleOfferDraw}><span>🤝</span> Offer Draw</button>
                </div>
            ) : (
                <button className="btn btn-quit" onClick={() => setGameStatus("start")}>Quit Game</button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}