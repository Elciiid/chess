// src/hooks/useChessGame.js
import { useState } from "react";
import { Chess } from "chess.js";

export function useChessGame() {
  const [game, setGame] = useState(new Chess());
  const [gameStatus, setGameStatus] = useState("");

  function makeMove(sourceSquare, targetSquare) {
    const gameCopy = new Chess(game.fen());
    
    try {
      const result = gameCopy.move({
        from: sourceSquare,
        to: targetSquare,
        promotion: "q", // Always promote to Queen for simplicity
      });

      if (result) {
        setGame(gameCopy);
        updateGameStatus(gameCopy);
        return true;
      }
    } catch (e) {
      return false;
    }
    return false;
  }

  function updateGameStatus(gameInstance) {
    if (gameInstance.isGameOver()) {
      if (gameInstance.isCheckmate()) {
        setGameStatus("Checkmate! Game over.");
      } else if (gameInstance.isDraw()) {
        setGameStatus("Draw! Game over.");
      } else {
        setGameStatus("Game over.");
      }
    } else if (gameInstance.inCheck()) {
        setGameStatus("Check!");
    } else {
        setGameStatus("");
    }
  }

  function resetGame() {
    setGame(new Chess());
    setGameStatus("");
  }

  return { game, gameStatus, makeMove, resetGame };
}