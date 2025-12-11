const targetValueDefault = '';
const targetValueStripe = '';

function fillInputs() {
  console.log('Checking for inputs to fill...');
  const inputs = document.querySelectorAll('input[id^="selectUser"]');
  if (inputs.length === 0) {
    console.log('No matching inputs found.');
    return;
  }
  inputs.forEach(input => {
    const isStripe = input.id === 'selectUserStripe--0';
    const targetValue = isStripe ? targetValueStripe : targetValueDefault;
    if (input.value !== targetValue) {
      console.log(`Attempting to fill input ID: ${input.id} with value: ${targetValue}`);
      // Set value directly
      input.value = targetValue;
      // Dispatch input and change events to trigger React/Retool state updates
      ['input', 'change'].forEach(eventType => {
        const event = new Event(eventType, { bubbles: true });
        input.dispatchEvent(event);
      });
      input.blur(); // Remove focus
      console.log(`Filled input ID: ${input.id} with value: ${input.value}`);
      // Verify if value stuck after a short delay
      setTimeout(() => {
        if (input.value !== targetValue) {
          console.warn(`Input ID: ${input.id} reverted to: ${input.value}`);
        } else {
          console.log(`Input ID: ${input.id} successfully retained value: ${targetValue}`);
        }
      }, 100);
    } else {
      console.log(`Input ID: ${input.id} already has correct value: ${targetValue}`);
    }
  });
}

// Run once on load
fillInputs();

// Retry a few times in case of late rendering
const maxRetries = 3;
let retryCount = 0;
const retryInterval = setInterval(() => {
  if (retryCount >= maxRetries) {
    clearInterval(retryInterval);
    console.log('Stopped retrying: max attempts reached.');
    return;
  }
  console.log(`Retry attempt ${retryCount + 1}/${maxRetries}`);
  fillInputs();
  retryCount++;
}, 1000);

// Observe for dynamic additions
const observer = new MutationObserver(fillInputs);
observer.observe(document.body, { childList: true, subtree: true });